import { UI_LANGUAGES, setUiLanguage, t, useUiLanguage } from "../i18n";
import { toast } from "../toast";

export default function UiLanguage({ className = "" }) {
  const code = useUiLanguage();
  const change = async (event) => {
    if (!(await setUiLanguage(event.target.value))) toast.error("Couldn't load that language. Check your connection.");
  };
  return (
    <select aria-label={t("Menu language")} value={code} onChange={change} className={`input w-auto py-2 text-sm bg-zinc-900 ${className}`}>
      {UI_LANGUAGES.map(({ code: id, name }) => <option key={id} value={id} lang={id}>{name}</option>)}
    </select>
  );
}
