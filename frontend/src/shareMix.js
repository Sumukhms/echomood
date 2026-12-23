import axios from "axios";
import { readSession } from "./api";
import { shareOrCopy } from "./toast";

export const inviteLink = (code) => `${window.location.origin}/join/${code}`;

/** A link that opens exactly these songs. Falls back to a link that searches for the first one. */
export async function mixLink({ name, mood, tracks }) {
  if (readSession()) {
    try {
      const { data } = await axios.post("http://localhost:5000/api/share", { name, mood, tracks }, { timeout: 8000 });
      return `${window.location.origin}/m/${data.id}`;
    } catch { /* use the search link */ }
  }
  return `${window.location.origin}/?play=${encodeURIComponent(tracks?.[0]?.track_name || name || "")}`;
}

export async function shareMix({ name, tracks }, text = "Listen to this on EchoMood") {
  return shareOrCopy({ title: `${name} on EchoMood`, text, url: await mixLink({ name, tracks }) });
}
