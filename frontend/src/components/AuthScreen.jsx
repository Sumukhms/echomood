import { useEffect, useState } from "react";
import axios from "axios";
import { saveSession } from "../api";
import { countVisit } from "../usage";
import { t } from "../i18n";

export default function AuthScreen({ setAuth, initialMode = "login", note = "", onClose }) {
  const [mode, setMode] = useState(initialMode);
  const [remember, setRemember] = useState(true);
  const [adult, setAdult] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [registration, setRegistration] = useState(null);
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState("idle");
  const [message, setMessage] = useState("");

  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => countVisit("door"), []);

  const submitLabel = mode === "login" ? "Log in" : mode === "register" ? "Create account" : "Reset password";
  const endpoint = mode === "login" ? "/api/auth/login" : mode === "register" ? "/api/auth/register" : "/api/auth/reset_password";

  const finishSignIn = (session) => {
    saveSession(session);
    setAuth({ username: session.username, token: session.token });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setMessage("Please enter both username and password.");
      return;
    }

    setStatus("loading");
    setMessage("");
    setNotice("");

    try {
      const response = await axios.post(`http://localhost:5000${endpoint}`, {
        username: username.trim(),
        password,
        ...(mode !== "forgot_password" && { remember }),
        ...(mode === "register" && { adult }),
        ...(mode === "forgot_password" && { recovery_code: recoveryCode.trim() }),
      });

      const data = response.data;
      if (data.success) {
        if (mode === "forgot_password") {
          setNotice(data.message);
          setRecoveryCode("");
          setMode("login");
          setPassword("");
        } else {
          const session = { username: data.user.username, token: data.token, ...(data.refresh && { refresh: data.refresh }) };
          if (mode === "register") setRegistration({ session, code: data.recovery_code });
          else finishSignIn(session);
        }
      } else {
        setMessage(data.message || "Something went wrong.");
      }
    } catch (error) {
      const errorText =
        error.response?.data?.message || "Unable to reach the server.";
      setMessage(errorText);
    } finally {
      setStatus("idle");
    }
  };

  if (registration) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-950 p-6">
        <div className="w-full max-w-md card p-6 sm:p-8 space-y-4">
          <h1 className="text-2xl font-bold text-white">Save your recovery code</h1>
          <p className="text-sm text-zinc-300">Copy this one-time code somewhere safe. You can use it to reset your password.</p>
          <code className="block select-all break-all rounded-xl bg-zinc-950 p-4 font-mono text-sm text-gold-300">{registration.code}</code>
          <button
            type="button"
            onClick={() => finishSignIn(registration.session)}
            className="btn-primary w-full py-3.5"
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 bg-zinc-950 bg-[radial-gradient(120%_60%_at_50%_0%,rgba(212,175,55,0.10),transparent_70%)]">
      {onClose && <button type="button" onClick={onClose} className="btn-ghost absolute top-4 left-4">← {t("Back")}</button>}
      <div className="w-full max-w-md card p-6 sm:p-8 shadow-2xl">
        <div className="mb-6 text-center">
          <p className="font-serif italic text-3xl text-white mb-4">Echomood</p>
          <h1 className="text-2xl font-bold text-white">
            {t(mode === "register" ? "Create your account" : mode === "forgot_password" ? "Reset your password" : "Welcome back")}
          </h1>
          <p className={`mt-1 text-sm ${note ? "text-gold-400" : "text-zinc-400"}`}>{note || t("Music that matches how you feel.")}</p>
        </div>

        <div className="flex items-center justify-center gap-2 mb-6">
          {["login", "register"].map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                setMode(option);
                setMessage("");
                setNotice("");
                setPassword("");
                setRecoveryCode("");
              }}
              className={`chip ${mode === option ? "chip-active" : ""}`}
            >
              {t(option === "login" ? "Log in" : "Sign up")}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="label block mb-1.5">
              {t("Username")}
            </label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="input py-3"
              placeholder="Type your username"
              autoComplete="username"
            />
          </div>
          {mode === "forgot_password" && (
            <label className="label block">
              {t("Recovery code")}
              <input
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                className="input mt-1.5 py-3"
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </label>
          )}
          <div className="relative">
            <label className="label block mb-1.5">
              {t(mode === "forgot_password" ? "New password" : "Password")}
            </label>
            <input
              type={showPassword ? "text" : "password"}
              required
              minLength={mode === "login" ? undefined : 15}
              maxLength={mode === "login" ? undefined : 128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input py-3 pr-12"
              placeholder={mode === "forgot_password" ? "Type your new password" : "Type your password"}
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-[2.35rem] text-zinc-400 hover:text-white"
              title="Toggle Password Visibility"
            >
              {showPassword ? (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" /></svg>
              ) : (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
              )}
            </button>
          </div>

          {mode !== "login" && (
            <p className="meta">{t("Use 15 to 128 characters for your password.")}</p>
          )}

          {notice && <p role="status" className="text-sm text-gold-400">{notice}</p>}

          {mode === "login" && (
            <div className="text-right mt-1">
              <button 
                type="button" 
                onClick={() => {
                  setMode("forgot_password");
                  setMessage("");
                  setNotice("");
                  setPassword("");
                }}
                className="text-xs font-medium text-gold-400 hover:text-gold-300"
              >
                {t("Forgot password?")}
              </button>
            </div>
          )}

          {mode === "register" && (
            <label className="flex items-start gap-3 text-sm text-zinc-300">
              <input type="checkbox" required checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-1 accent-gold-500" />
              <span>I am 18 or older, and I accept the <a className="text-gold-400 underline" href="/terms.html" target="_blank" rel="noreferrer">terms</a> and
                have read the <a className="text-gold-400 underline" href="/privacy.html" target="_blank" rel="noreferrer">privacy page</a>.</span>
            </label>
          )}
          {mode !== "forgot_password" && (
            <label className="flex items-start gap-3 text-sm text-zinc-300">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-1 accent-gold-500" />
              <span>{t("Keep me signed in")}<span className="block text-xs text-zinc-400">{t("Untick this on a shared phone or computer.")}</span></span>
            </label>
          )}

          {message && (
            <div className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
              {message}
            </div>
          )}

          <button
            type="submit"
            disabled={status === "loading"}
            className="btn-primary w-full py-3.5 text-base"
          >
            {t(status === "loading" ? "Please wait…" : submitLabel)}
          </button>
        </form>
      </div>
    </div>
  );
}
