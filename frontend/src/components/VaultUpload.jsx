import { useState } from "react";
import axios from "axios";
import { toast } from "../toast";

export default function VaultUpload({ username }) {
  const [file, setFile] = useState(null);
  const [trackName, setTrackName] = useState("");
  const [artistName, setArtistName] = useState("");
  const [moods, setMoods] = useState("");
  const [rights, setRights] = useState(false);
  const [status, setStatus] = useState("idle"); // idle, uploading, success, error
  const [detectedMoods, setDetectedMoods] = useState([]);

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!file) return toast.error("Choose an audio file first.");

    setStatus("uploading");
    if (!username) {
      setStatus("error");
      return setTimeout(() => setStatus("idle"), 2000);
    }

    const formData = new FormData();
    formData.append("audio", file);
    formData.append("track_name", trackName);
    formData.append("artist_name", artistName);
    formData.append("moods", moods); // e.g., "energetic, party"
    formData.append("username", username);
    formData.append("rights", rights ? "yes" : "");

    try {
      const res = await axios.post("http://localhost:5000/api/vault/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" }, timeout: 0, // analysis/upload can take longer than the default
      });
      setDetectedMoods(res.data.detected_moods || []);
      setStatus("success");
      
      // Dispatch update to refresh VaultGallery list
      window.dispatchEvent(new Event('vaultUpdate'));
      
      // Reset form after 4 seconds to allow reading the AI tags
      setTimeout(() => {
        setStatus("idle");
        setFile(null);
        setTrackName("");
        setArtistName("");
        setMoods("");
        setDetectedMoods([]);
        setRights(false);
      }, 4000);
    } catch (error) {
      const message = error.response?.status === 413
        ? "Choose an audio file under 50 MB."
        : error.response?.data?.error || error.response?.data?.message || "Upload failed. Please try again.";
      toast.error(message);
      setStatus("error");
    }
  };

  return (
    <div className="w-full max-w-md card-pad">
      {!username && (
        <div className="mb-6 rounded-2xl border border-red-400/20 bg-red-500/10 p-4 text-sm text-red-100">
          You must be logged in to upload to your vault.
        </div>
      )}
      <h2 className="section-title mb-5">
        Upload a song
      </h2>

      <form onSubmit={handleUpload} className="flex flex-col gap-4">
        <div>
          <label className="label">
            Audio File (.mp3, .wav)
          </label>
          <input
            type="file"
            accept="audio/*"
            onChange={(e) => setFile(e.target.files[0])}
            className="input mt-1.5 p-2 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:bg-gold-500 file:text-black hover:file:bg-gold-400"
          />
        </div>

        <div>
          <label className="label">
            Track Name
          </label>
          <input
            type="text"
            value={trackName}
            onChange={(e) => setTrackName(e.target.value)}
            required
            className="input mt-1.5"
            placeholder="e.g. Midnight Drive"
          />
        </div>

        <div>
          <label className="label">
            Artist Name
          </label>
          <input
            type="text"
            value={artistName}
            onChange={(e) => setArtistName(e.target.value)}
            required
            className="input mt-1.5"
            placeholder="e.g. The Synthwave Kids"
          />
        </div>

        <div>
          <label className="label">
            Mood Tags (Comma Separated)
          </label>
          <input
            type="text"
            value={moods}
            onChange={(e) => setMoods(e.target.value)}
            required
            className="input mt-1.5"
            placeholder="e.g. nostalgic, calm, energetic"
          />
        </div>

        <label className="flex items-start gap-3 text-sm text-zinc-300">
          <input type="checkbox" required checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1 accent-gold-500" />
          <span>I made this audio, or I have the right to use it here.</span>
        </label>

        <button
          type="submit"
          disabled={status === "uploading"}
          className="btn-primary w-full py-3 mt-2"
        >
          {status === "uploading"
            ? "Uploading…"
            : status === "success"
              ? "✓ Uploaded"
              : "Upload"}
        </button>
      </form>

      {status === "success" && (
        <div className="mt-6 p-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-100 text-xs text-center animate-fade-in">
          <p className="font-bold mb-1 text-sm text-emerald-400">✓ Track secured in Vault!</p>
          {detectedMoods.length > 0 ? (
            <p className="text-zinc-400">
              AI acoustic tags added: <span className="text-gold-400 font-semibold">{detectedMoods.join(", ")}</span>
            </p>
          ) : (
            <p className="text-zinc-400">Acoustic analysis complete.</p>
          )}
        </div>
      )}
    </div>
  );
}
