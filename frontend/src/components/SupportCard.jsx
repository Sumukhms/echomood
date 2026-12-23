/** A helpline, shown when someone writes or says something that suggests they may be in danger. */
export default function SupportCard({ message, note, onClose }) {
  return (
    <div role="alert" className="card mt-3 p-4 sm:p-5 text-sm animate-fade-in">
      <p className="text-white leading-relaxed">{message}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <a href="tel:14416" className="btn-primary px-4 py-2">Call 14416</a>
        <a href="tel:112" className="btn-secondary px-4 py-2">Emergency 112</a>
        <button type="button" onClick={onClose} className="btn-ghost px-4 py-2">Close</button>
      </div>
      <p className="meta mt-3">{note}</p>
    </div>
  );
}
