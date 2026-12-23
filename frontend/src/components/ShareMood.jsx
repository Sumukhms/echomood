import { shareMoodCard } from "../shareCard";

/** Sharing how you feel is always a choice, so this asks before making the card. */
export default function ShareMood({ mix, onClose }) {
  const share = (showMood) => {
    onClose();
    // Without the mood, the mix name goes too: names like "Midnight Tears" give it away
    shareMoodCard(showMood ? mix : { ...mix, mood: null, name: "My EchoMood mix" });
  };
  return (
    <div role="group" aria-label="Share this mix" className="card p-4 mt-3 text-sm text-white animate-fade-in">
      <p>Show that you&apos;re feeling <strong>{mix.mood}</strong> on the card?</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn-primary px-4 py-2" onClick={() => share(false)}>Hide my mood</button>
        <button type="button" className="btn-secondary px-4 py-2" onClick={() => share(true)}>Show my mood</button>
        <button type="button" className="btn-ghost px-4 py-2" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
