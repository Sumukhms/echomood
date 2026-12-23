import { useState } from "react";
import axios from "axios";
import SupportCard from "./SupportCard";
import { t } from "../i18n";

/** A private note on one Journal entry. */
export default function JournalNote({ entry, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(entry.note || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [support, setSupport] = useState("");

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post("http://localhost:5000/api/mood/note", { id: entry.id, note: text });
      onSaved(entry.id, data.note);
      setSupport(data.support ? data.message : "");
      setEditing(false);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't save the note. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1">
      {editing ? (
        <form onSubmit={save}>
          <textarea autoFocus aria-label="Note" className="input w-full py-2 text-sm" rows={3} maxLength={500} value={text}
            onChange={(e) => setText(e.target.value)} placeholder="What was going on? Only you can see this." />
          {error && <p role="alert" className="mt-1 text-xs text-red-300">{error}</p>}
          <div className="mt-2 flex gap-2">
            <button className="btn-primary px-3 py-1.5 text-xs" disabled={busy}>{t("Save")}</button>
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => { setEditing(false); setText(entry.note || ""); }}>{t("Cancel")}</button>
          </div>
        </form>
      ) : (
        <button type="button" className={`text-left text-sm whitespace-pre-wrap break-words ${entry.note ? "text-zinc-200" : "text-zinc-400 underline"}`}
          title={entry.note ? "Edit note" : undefined} onClick={() => setEditing(true)}>{entry.note || t("Add a note")}</button>
      )}
      {support && <SupportCard message={support} note="Your note is saved in your Journal. Only you can see it." onClose={() => setSupport("")} />}
    </div>
  );
}
