// Shareable mood card: an image of the current mix (mood, name, top songs) plus a link.
// Drawn only from local assets and text, so the canvas is never "tainted" by
// cross-origin images and can always be exported.
import { toast, copyWithToast } from "./toast";
import { MOODS } from "./components/moods";
import { mixLink } from "./shareMix";

const COLORS = {
  happy: ["#ea580c", "#fcd34d"], sad: ["#1e3a8a", "#60a5fa"], angry: ["#7f1d1d", "#ef4444"],
  calm: ["#064e3b", "#34d399"], energetic: ["#be185d", "#f472b6"], romantic: ["#9f1239", "#fb7185"],
  nostalgic: ["#854d0e", "#fbbf24"], focused: ["#4c1d95", "#a78bfa"], party: ["#6d28d9", "#c084fc"],
  sleepy: ["#0f172a", "#64748b"],
};
const W = 1080, H = 1350; // 4:5, fits Instagram and WhatsApp previews

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxWidth) t = t.slice(0, -1);
  return t + "…";
}

export async function drawMoodCard({ mood, name, tracks }) {
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  await document.fonts?.ready;
  const [c1, c2] = COLORS[mood] || ["#27272a", "#52525b"];
  const label = MOODS.find((m) => m.id === mood);

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, c1); bg.addColorStop(1, c2);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(0,0,0,0.38)"; ctx.fillRect(0, 0, W, H);

  const font = (weight, size) => `${weight} ${size}px Inter, system-ui, sans-serif`;
  ctx.fillStyle = "#fff"; ctx.textBaseline = "top";

  ctx.font = "160px system-ui, 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif";
  ctx.fillText(label?.emoji || "🎵", 90, 110);
  ctx.font = font(600, 44); ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.fillText(label ? `I'm feeling ${label.label.toLowerCase()}` : "A mix for you", 90, 330);
  ctx.font = font(800, 86); ctx.fillStyle = "#fff";
  ctx.fillText(fitText(ctx, name || "My EchoMood mix", W - 180), 90, 395);

  ctx.font = font(600, 36); ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillText("On repeat right now", 90, 560);
  (tracks || []).slice(0, 5).forEach((t, i) => {
    const y = 625 + i * 104;
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.beginPath(); ctx.roundRect?.(80, y - 14, W - 160, 88, 22); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = font(700, 38);
    ctx.fillText(fitText(ctx, t.track_name || "", W - 260), 120, y);
    ctx.fillStyle = "rgba(255,255,255,0.7)"; ctx.font = font(500, 30);
    ctx.fillText(fitText(ctx, t.artist_name || "", W - 260), 120, y + 44);
  });

  const logo = await loadImage("/pwa-192x192.png");
  if (logo) ctx.drawImage(logo, 90, H - 170, 84, 84);
  ctx.fillStyle = "#fff"; ctx.font = "italic 500 54px 'Playfair Display', Georgia, serif";
  ctx.fillText("Echomood", 194, H - 160);
  ctx.font = font(500, 30); ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillText("Music that matches how you feel", 196, H - 96);

  // JPEG: same look for a flat card, about a fifth of the size of PNG (kinder to mobile data)
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
}

/** `mix.mood` is only set when the person chose to show it. Shares the card through the OS share sheet; otherwise download it and copy the link. */
export async function shareMoodCard(mix) {
  const link = mixLink(mix);
  const text = `My ${mix.mood || ""} mix on EchoMood`.replace(/\s+/g, " ");
  let blob;
  try {
    blob = await drawMoodCard(mix);
  } catch {
    blob = null;
  }
  const url = await link;
  if (!blob) {
    toast.error("Couldn't create the card. Sharing the link instead.");
    return copyWithToast(url);
  }
  const file = new File([blob], `echomood-${mix.mood || "mix"}.jpg`, { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: text, text: `${text} ${url}` });
      return;
    } catch (e) {
      if (e?.name === "AbortError") return; // user closed the share sheet
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  await copyWithToast(url, "Card downloaded, link copied");
}
