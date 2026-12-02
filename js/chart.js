/**
 * chart.js — canvas line/area chart with crosshair + tooltip.
 * Handles devicePixelRatio scaling and resize via ResizeObserver.
 */

const fmtPrice = (p) => {
  if (p >= 1000) return p.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  if (p >= 0.01) return p.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return "$" + p.toFixed(10).replace(/0+$/, "").replace(/\.$/, ".0"); // tiny prices keep significant digits
};

/**
 * Append the live market price as the final point so the drawn line, the
 * "Now" stat, and the Period % all describe the same instant as the price
 * cards. Without this, a cached history series (5-min TTL) can show a stale
 * "Now" next to a freshly refreshed card.
 */
export function withLivePoint(points, livePrice, now = Date.now()) {
  if (!points?.length || livePrice === null || livePrice === undefined || !Number.isFinite(livePrice)) return points;
  const last = points[points.length - 1];
  if (now <= last.t) return points;
  return [...points, { t: now, price: livePrice }];
}

export class PriceChart {
  constructor(canvas, tooltipEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.tooltip = tooltipEl;
    this.points = [];
    this.hoverIndex = null;
    this._bindPointer();
    this._ro = new ResizeObserver(() => this.draw());
    this._ro.observe(canvas.parentElement);
  }

  setData(points) {
    this.points = points;
    this.hoverIndex = null;
    this.draw();
  }

  _bindPointer() {
    const onMove = (clientX) => {
      if (!this.points.length) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const { padL, plotW } = this._geom(rect.width);
      const ratio = Math.min(1, Math.max(0, (x - padL) / plotW));
      this.hoverIndex = Math.round(ratio * (this.points.length - 1));
      this.draw();
    };
    this.canvas.addEventListener("pointermove", (e) => onMove(e.clientX));
    this.canvas.addEventListener("pointerdown", (e) => onMove(e.clientX));
    this.canvas.addEventListener("pointerleave", () => {
      this.hoverIndex = null;
      this.tooltip.style.opacity = "0";
      this.draw();
    });
  }

  _geom(w) {
    const padL = 8, padR = 64, padT = 12, padB = 22;
    return { padL, padR, padT, padB, plotW: Math.max(10, w - padL - padR) };
  }

  draw() {
    const parent = this.canvas.parentElement;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!this.points.length) {
      ctx.fillStyle = "#8b93a7";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("No chart data", w / 2, h / 2);
      return;
    }

    const { padL, padT, padB, plotW } = this._geom(w);
    const plotH = h - padT - padB;
    const prices = this.points.map((p) => p.price);
    let min = Math.min(...prices);
    let max = Math.max(...prices);
    if (min === max) { min *= 0.99; max *= 1.01; }
    const span = max - min;
    min -= span * 0.06;
    max += span * 0.06;

    const X = (i) => padL + (i / (this.points.length - 1)) * plotW;
    const Y = (p) => padT + (1 - (p - min) / (max - min)) * plotH;

    const up = prices[prices.length - 1] >= prices[0];
    const line = up ? "#2ebd85" : "#f6465d";

    // gridlines + price labels
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "left";
    for (let g = 0; g <= 4; g++) {
      const p = min + ((max - min) * g) / 4;
      const y = Y(p);
      ctx.strokeStyle = "rgba(139,147,167,0.14)";
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillStyle = "#8b93a7";
      ctx.fillText(fmtPrice(p), padL + plotW + 6, y + 3);
    }

    // area fill
    ctx.beginPath();
    this.points.forEach((p, i) => (i === 0 ? ctx.moveTo(X(i), Y(p.price)) : ctx.lineTo(X(i), Y(p.price))));
    ctx.lineTo(X(this.points.length - 1), padT + plotH);
    ctx.lineTo(X(0), padT + plotH);
    ctx.closePath();
    ctx.fillStyle = up ? "rgba(46,189,133,0.10)" : "rgba(246,70,93,0.10)";
    ctx.fill();

    // line
    ctx.beginPath();
    this.points.forEach((p, i) => (i === 0 ? ctx.moveTo(X(i), Y(p.price)) : ctx.lineTo(X(i), Y(p.price))));
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.stroke();

    // x labels: first / mid / last date (edge labels clamped inside the plot)
    ctx.fillStyle = "#8b93a7";
    const fmtDate = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const lastI = this.points.length - 1;
    ctx.textAlign = "left";
    ctx.fillText(fmtDate(this.points[0].t), padL, h - 6);
    ctx.textAlign = "center";
    ctx.fillText(fmtDate(this.points[Math.floor(lastI / 2)].t), X(Math.floor(lastI / 2)), h - 6);
    ctx.textAlign = "right";
    ctx.fillText(fmtDate(this.points[lastI].t), padL + plotW, h - 6);

    // crosshair
    if (this.hoverIndex !== null && this.points[this.hoverIndex]) {
      const i = this.hoverIndex;
      const p = this.points[i];
      const x = X(i), y = Y(p.price);
      ctx.strokeStyle = "rgba(230,235,245,0.35)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = line;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      const when = new Date(p.t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      this.tooltip.innerHTML = `<strong>${fmtPrice(p.price)}</strong><span>${when}</span>`;
      this.tooltip.style.opacity = "1";
      const tw = this.tooltip.offsetWidth;
      this.tooltip.style.left = Math.min(Math.max(4, x - tw / 2), w - tw - 4) + "px";
      this.tooltip.style.top = Math.max(4, y - 52) + "px";
    }
  }
}
