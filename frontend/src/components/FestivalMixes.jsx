import { useState } from "react";
import { t } from "../i18n";

const hiddenKey = (festival) => `echomood_hide_${festival.id}_${festival.date}`;

export default function FestivalMixes({ festivals, onStart, loading }) {
  const [hidden, setHidden] = useState([]);
  const shown = festivals.filter((f) => !hidden.includes(f.id) && !localStorage.getItem(hiddenKey(f)));
  if (!shown.length) return null;
  return (
    <section aria-label="Festival mixes" className="space-y-2">
      {shown.map((festival) => (
        <div key={festival.id} className="card flex items-center gap-3 px-4 py-3">
          <span className="text-2xl" aria-hidden>{festival.emoji}</span>
          <div className="flex-1 min-w-0">
            <h2 className="font-semibold text-white">{festival.name}</h2>
            <p className="meta">{new Date(festival.date + "T00:00").toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
          </div>
          <button type="button" className="btn-primary px-4 py-2 shrink-0" disabled={!!loading} onClick={() => onStart(festival.id)}>
            {loading === festival.id ? t("Starting…") : "▶ Play mix"}
          </button>
          <button type="button" className="text-zinc-400 hover:text-white p-1" aria-label={`Hide ${festival.name}`}
            onClick={() => { localStorage.setItem(hiddenKey(festival), "1"); setHidden([...hidden, festival.id]); }}>✕</button>
        </div>
      ))}
    </section>
  );
}
