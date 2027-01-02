import { useEffect, useRef, useState } from "react";
import { TOAST_EVENT } from "../toast";

const STYLES = {
  info: "bg-surface-3 text-white",
  success: "bg-surface-3 text-white",
  error: "bg-red-500/90 text-white",
};
const ICONS = { info: "ℹ️", success: "✓", error: "⚠️" };

/** Shows toast() messages stacked above the player; each disappears after a few seconds. */
export default function Toaster() {
  const [items, setItems] = useState([]);
  const nextId = useRef(0);

  useEffect(() => {
    const onToast = (e) => {
      const id = ++nextId.current;
      const { message, kind = "info", action } = e.detail || {};
      if (!message) return;
      setItems((list) => [...list.filter((t) => t.message !== message), { id, message, kind, action }].slice(-3));
      setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), action ? 7000 : kind === "error" ? 5000 : 3000);
    };
    window.addEventListener(TOAST_EVENT, onToast);
    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, []);

  return (
    <div
      aria-live="polite"
      className="fixed inset-x-0 z-[80] flex flex-col items-center gap-2 px-4 pointer-events-none"
      style={{ bottom: "calc(var(--player-space, 0px) + var(--nav-space, 0px) + 12px)" }}
    >
      {items.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={`pointer-events-auto max-w-md flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium shadow-2xl animate-fade-in ${STYLES[t.kind] || STYLES.info}`}
        >
          <span aria-hidden>{ICONS[t.kind]}</span>
          {t.message}
          {t.action && (
            <button
              onClick={() => { setItems((list) => list.filter((item) => item.id !== t.id)); t.action.run(); }}
              className="shrink-0 min-h-[32px] px-2 font-semibold text-gold-400 hover:underline"
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
