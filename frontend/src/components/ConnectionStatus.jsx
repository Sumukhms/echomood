import { useEffect, useState } from "react";
import { toast } from "../toast";

/**
 * A slim notice while the device is offline. When the connection returns it says so
 * and asks screens to refresh: `echomood:reconnected` (screens that failed retry)
 * and `libraryUpdate` (library, journal and likes reload).
 */
export default function ConnectionStatus() {
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => {
      setOffline(false);
      toast.success("Back online");
      window.dispatchEvent(new Event("echomood:reconnected"));
      window.dispatchEvent(new Event("libraryUpdate"));
    };
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  if (!offline) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-0 inset-x-0 z-[90] flex items-center justify-center gap-2 bg-amber-500 text-black text-sm font-semibold px-4 py-2"
    >
      <span aria-hidden>📡</span>
      You're offline. Songs that are already playing keep going; everything else will refresh when you're back.
    </div>
  );
}
