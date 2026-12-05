// Rotacım password reset page (issue #223).
//
// Firebase Auth sends the "reset password" email with a link to this page (Authentication → Templates →
// Password reset → Customize action URL). The link carries `mode=resetPassword`, a single-use `oobCode`, the
// project's public `apiKey` and an optional `lang`. The page checks the code with `verifyPasswordResetCode`
// and saves the new password with `confirmPasswordReset` (official Firebase JS SDK, no server needed).
//
// Privacy & security:
// - The code and the password are never written to localStorage/sessionStorage/cookies and never logged.
// - The code is removed from the address bar once the link is used up or rejected.
// - The page sends no Referer header (meta referrer) and only talks to Google/Firebase (CSP in the HTML).
// - Only the public web API key from the link is used. Nothing secret lives in this file.

// Optional: fill these in only if App Check is ENFORCED for Authentication (docs/RELEASE_CHECKLIST.md, 2d).
// They are public identifiers (Firebase Console → Project settings → Your apps → Web app, and the reCAPTCHA
// Enterprise site key registered under App Check), not secrets. Leave them empty when App Check is not enforced.
const FIREBASE_WEB_CONFIG = {
  projectId: "",
  appId: "",
  recaptchaEnterpriseSiteKey: "",
};

const SDK_VERSION = "13.4.0"; // pinned; bump together with a quick manual test of this page
const SDK_BASE = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;
const MIN_PASSWORD_LENGTH = 8; // same rule as the app's sign-up form

const STRINGS = {
  tr: {
    pageTitle: "Rotacım · Şifre Sıfırlama",
    title: "Şifreni yenile",
    checking: "Bağlantı kontrol ediliyor…",
    forAccount: "Hesap:",
    newPassword: "Yeni şifre",
    newPasswordPlaceholder: "En az 8 karakter",
    confirmPassword: "Yeni şifre (tekrar)",
    confirmPlaceholder: "Şifreni tekrar yaz",
    show: "Şifreyi göster",
    hide: "Şifreyi gizle",
    hint: "En az 8 karakter kullan. Başka sitelerde kullandığın bir şifreyi seçme.",
    save: "Şifreyi Güncelle",
    saving: "Güncelleniyor…",
    successTitle: "Şifren güncellendi.",
    successBody: "Rotacım uygulamasına dönüp yeni şifrenle giriş yapabilirsin. Bu sayfayı kapatabilirsin.",
    errorHelp: "Rotacım uygulamasında Giriş Yap → Şifremi Unuttum ile yeni bir bağlantı isteyebilirsin.",
    privacy: "Gizlilik Politikası",
    support: "Destek",
    tooShort: "Şifre en az 8 karakter olmalı.",
    mismatch: "Şifreler eşleşmiyor.",
    weak: "Bu şifre çok zayıf. Daha uzun veya tahmin edilmesi zor bir şifre dene.",
    network: "İnternet bağlantısı kurulamadı. Bağlantını kontrol edip tekrar dene.",
    tooMany: "Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar dene.",
    badLink: "Bu bağlantı geçersiz veya eksik. E-postadaki bağlantının tamamını açtığından emin ol.",
    wrongMode: "Bu bağlantı şifre sıfırlama için değil.",
    expired: "Bu bağlantının süresi dolmuş.",
    used: "Bu bağlantı geçersiz veya daha önce kullanılmış.",
    disabled: "Bu hesap devre dışı bırakılmış.",
    unavailable: "Şifre sıfırlama şu an tamamlanamıyor. Lütfen daha sonra tekrar dene.",
    generic: "Bir sorun oluştu. Lütfen tekrar dene.",
  },
  en: {
    pageTitle: "Rotacım · Reset Password",
    title: "Reset your password",
    checking: "Checking your link…",
    forAccount: "Account:",
    newPassword: "New password",
    newPasswordPlaceholder: "At least 8 characters",
    confirmPassword: "Confirm new password",
    confirmPlaceholder: "Type it again",
    show: "Show password",
    hide: "Hide password",
    hint: "Use at least 8 characters. Don't reuse a password from another site.",
    save: "Update Password",
    saving: "Updating…",
    successTitle: "Your password was updated.",
    successBody: "Go back to the Rotacım app and log in with your new password. You can close this page.",
    errorHelp: "In the Rotacım app, go to Log In → Forgot Password to get a new link.",
    privacy: "Privacy Policy",
    support: "Support",
    tooShort: "The password must be at least 8 characters.",
    mismatch: "The passwords don't match.",
    weak: "This password is too weak. Try a longer or less predictable one.",
    network: "Couldn't connect. Check your internet connection and try again.",
    tooMany: "Too many attempts. Try again in a few minutes.",
    badLink: "This link is invalid or incomplete. Make sure you opened the whole link from the email.",
    wrongMode: "This link isn't a password reset link.",
    expired: "This link has expired.",
    used: "This link is invalid or has already been used.",
    disabled: "This account has been disabled.",
    unavailable: "Password reset can't be completed right now. Please try again later.",
    generic: "Something went wrong. Please try again.",
  },
};

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
let lang = pickLanguage(params.get("lang"));
let currentErrorKey = null;
let currentFormErrorKey = null;
let revealed = false;
let auth = null;
let sdk = null;

function pickLanguage(requested) {
  const candidate = (requested || navigator.language || "tr").toLowerCase();
  return candidate.startsWith("tr") ? "tr" : "en";
}

function t(key) {
  return STRINGS[lang][key] ?? STRINGS.en[key] ?? "";
}

function applyLanguage() {
  document.documentElement.lang = lang;
  document.title = t("pageTitle");
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  document.querySelectorAll(".lang button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.lang === lang));
  });
  $("reveal").textContent = revealed ? t("hide") : t("show");
  if (currentErrorKey) $("error-text").textContent = t(currentErrorKey);
  if (currentFormErrorKey) $("form-error").textContent = t(currentFormErrorKey);
  if ($("submit").disabled) $("submit").textContent = t("saving");
}

function show(state) {
  ["loading", "form", "success", "error"].forEach((name) => {
    $(`state-${name}`).hidden = name !== state;
  });
}

/** Removes the single-use code from the address bar and history once it can't be used any more. */
function forgetCode() {
  window.history.replaceState(null, "", window.location.pathname);
}

function fail(key) {
  currentErrorKey = key;
  $("error-text").textContent = t(key);
  show("error");
  forgetCode();
}

function setFormError(key) {
  currentFormErrorKey = key;
  $("form-error").textContent = key ? t(key) : "";
  const invalid = key === "tooShort" || key === "weak" ? "password" : key === "mismatch" ? "confirm" : null;
  $("password").setAttribute("aria-invalid", String(invalid === "password"));
  $("confirm").setAttribute("aria-invalid", String(invalid === "confirm"));
  if (invalid) $(invalid).focus();
}

/** Firebase error code → message key, and whether the link itself is unusable. */
function describe(error) {
  switch (error && error.code) {
    case "auth/expired-action-code": return { key: "expired", fatal: true };
    case "auth/invalid-action-code":
    case "auth/user-not-found": return { key: "used", fatal: true };
    case "auth/user-disabled": return { key: "disabled", fatal: true };
    case "auth/weak-password": return { key: "weak", fatal: false };
    case "auth/network-request-failed": return { key: "network", fatal: false };
    case "auth/too-many-requests": return { key: "tooMany", fatal: false };
    case "auth/invalid-api-key": return { key: "badLink", fatal: true };
    default: return { key: "unavailable", fatal: false };
  }
}

async function loadSdk(apiKey) {
  const [appModule, authModule] = await Promise.all([
    import(`${SDK_BASE}/firebase-app.js`),
    import(`${SDK_BASE}/firebase-auth.js`),
  ]);
  const config = { apiKey };
  if (FIREBASE_WEB_CONFIG.projectId) config.projectId = FIREBASE_WEB_CONFIG.projectId;
  if (FIREBASE_WEB_CONFIG.appId) config.appId = FIREBASE_WEB_CONFIG.appId;
  const app = appModule.initializeApp(config);

  if (FIREBASE_WEB_CONFIG.appId && FIREBASE_WEB_CONFIG.recaptchaEnterpriseSiteKey) {
    const appCheck = await import(`${SDK_BASE}/firebase-app-check.js`);
    appCheck.initializeAppCheck(app, {
      provider: new appCheck.ReCaptchaEnterpriseProvider(FIREBASE_WEB_CONFIG.recaptchaEnterpriseSiteKey),
      isTokenAutoRefreshEnabled: false,
    });
  }

  auth = authModule.getAuth(app);
  auth.languageCode = lang;
  sdk = authModule;
}

async function start() {
  applyLanguage();
  document.querySelectorAll(".lang button").forEach((button) => {
    button.addEventListener("click", () => {
      lang = button.dataset.lang;
      if (auth) auth.languageCode = lang;
      applyLanguage();
    });
  });

  const mode = params.get("mode");
  const oobCode = params.get("oobCode") || "";
  const apiKey = params.get("apiKey") || "";

  if (mode && mode !== "resetPassword") return fail("wrongMode");
  if (!/^[A-Za-z0-9_-]{10,2048}$/.test(oobCode) || !/^AIza[0-9A-Za-z_-]{35}$/.test(apiKey)) return fail("badLink");

  try {
    await loadSdk(apiKey);
  } catch {
    return fail("unavailable");
  }

  let email;
  try {
    email = await sdk.verifyPasswordResetCode(auth, oobCode);
  } catch (error) {
    const { key, fatal } = describe(error);
    return fatal ? fail(key) : fail(key === "network" || key === "tooMany" ? key : "unavailable");
  }

  $("account").textContent = email;
  show("form");
  $("password").focus();

  $("reveal").addEventListener("click", () => {
    revealed = !revealed;
    $("password").type = revealed ? "text" : "password";
    $("confirm").type = revealed ? "text" : "password";
    $("reveal").setAttribute("aria-pressed", String(revealed));
    $("reveal").textContent = revealed ? t("hide") : t("show");
  });

  $("reset-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = $("password").value;
    const confirm = $("confirm").value;
    if (password.length < MIN_PASSWORD_LENGTH) return setFormError("tooShort");
    if (password !== confirm) return setFormError("mismatch");
    setFormError(null);

    const submit = $("submit");
    submit.disabled = true;
    submit.textContent = t("saving");
    try {
      await sdk.confirmPasswordReset(auth, oobCode, password);
      $("password").value = "";
      $("confirm").value = "";
      show("success");
      forgetCode();
    } catch (error) {
      const { key, fatal } = describe(error);
      if (fatal) return fail(key);
      setFormError(key);
    } finally {
      submit.disabled = false;
      submit.textContent = t("save");
    }
  });
}

start();
