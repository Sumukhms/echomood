import { useState } from 'react';
import axios from 'axios';
import { toast } from "../toast";

import { LANGUAGES } from "./languages";
import { t } from "../i18n";

export default function Onboarding({ onComplete, username }) {
  const [selectedLanguages, setSelectedLanguages] = useState(() => {
    try { return JSON.parse(localStorage.getItem("echomood_guest_languages")) || []; } catch { return []; }
  });

  const [isSaving, setIsSaving] = useState(false);

  const toggleSelection = (item, list, setList) => {
    if (list.includes(item)) {
      setList(list.filter(i => i !== item));
    } else {
      setList([...list, item]);
    }
  };

  const handleFinish = async () => {
    // Ensure they picked at least one language
    if (selectedLanguages.length === 0) {
      toast.error("Pick at least one language.");
      return;
    }
    
    setIsSaving(true);
    try {
      const preferences = { languages: selectedLanguages };
      if (username) {
        await axios.post("http://localhost:5000/api/profile", {
          username,
          preferences
        });
      }
      onComplete(preferences);
    } catch (err) {
      console.error("Failed to save onboarding preferences", err);
      toast.error("Couldn't save your languages. You can set them later in Profile.");
      // still proceed so they aren't stuck
      onComplete({ languages: selectedLanguages });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto card p-6 sm:p-8 animate-fade-in">
      <h2 className="text-2xl font-bold text-white mb-1">{t("Which languages do you listen to?")}</h2>
      <p className="text-sm text-zinc-400 mb-6">Pick one or more. Your mixes and radio will favour them, and you can change this later in Profile.</p>

      {/* Languages Section */}
      <div className="w-full mb-8 text-left">
                <div className="flex flex-wrap gap-2">
          {LANGUAGES.map(lang => (
            <button
              key={lang}
              onClick={() => toggleSelection(lang, selectedLanguages, setSelectedLanguages)}
              className={`chip ${selectedLanguages.includes(lang) ? 'chip-active' : ''}`}
            >
              {lang}
            </button>
          ))}
        </div>
      </div>

      <button 
        onClick={handleFinish}
        disabled={isSaving}
        className="btn-primary w-full py-3.5 text-base"
      >
        {isSaving ? "Saving…" : t("Start listening")}
      </button>
    </div>
  );
}