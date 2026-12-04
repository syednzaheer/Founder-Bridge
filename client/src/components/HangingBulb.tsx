import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/contexts/ThemeContext";

export function HangingBulb() {
  const { theme, toggleTheme } = useTheme();
  const [phase, setPhase] = useState<"idle" | "shattering" | "restoring">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!toggleTheme) return null;

  const isDark = theme === "dark";

  const handleClick = () => {
    if (phase !== "idle") return;

    if (!isDark) {
      setPhase("shattering");
      toggleTheme();
      timerRef.current = window.setTimeout(() => setPhase("idle"), 520);
      return;
    }

    setPhase("restoring");
    toggleTheme();
    timerRef.current = window.setTimeout(() => setPhase("idle"), 460);
  };

  return (
    <button
      type="button"
      className={[
        "hanging-bulb",
        isDark ? "is-broken" : "is-lit",
        phase === "shattering" ? "is-shattering" : "",
        phase === "restoring" ? "is-restoring" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={handleClick}
      aria-label={isDark ? "Restore bulb to switch to light theme" : "Shatter bulb to switch to dark theme"}
      aria-pressed={isDark}
      title={isDark ? "Restore light" : "Dim the lights"}
    >
      <svg viewBox="0 0 64 116" width="52" height="94" aria-hidden="true">
        <defs>
          <radialGradient id="bulb-glow" cx="46%" cy="42%" r="54%">
            <stop offset="0%" stopColor="#fffdf2" />
            <stop offset="45%" stopColor="#ffe59e" />
            <stop offset="82%" stopColor="#f2b857" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#d98a36" stopOpacity="0.85" />
          </radialGradient>
          <linearGradient id="socket-metal" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#3c332f" />
            <stop offset="45%" stopColor="#75655b" />
            <stop offset="100%" stopColor="#2e2724" />
          </linearGradient>
          <linearGradient id="cord-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#2b2421" />
            <stop offset="50%" stopColor="#6b5c54" />
            <stop offset="100%" stopColor="#2b2421" />
          </linearGradient>
        </defs>

        {/* Ceiling cap */}
        <path d="M24 0h16l-2 4H26z" fill="#3b322e" />

        {/* Thin realistic pendant cord */}
        <path
          d="M32 3 C31.4 18, 32.5 31, 32 45"
          stroke="url(#cord-grad)"
          strokeWidth="1.9"
          strokeLinecap="round"
          fill="none"
        />

        {/* Brass/dark socket */}
        <rect x="25.5" y="44" width="13" height="6" rx="1.5" fill="url(#socket-metal)" />
        <rect x="24" y="50" width="16" height="9" rx="2" fill="url(#socket-metal)" />
        <line x1="24.5" y1="53" x2="39.5" y2="53" stroke="rgba(255,250,243,0.22)" strokeWidth="0.9" />
        <line x1="24.5" y1="56" x2="39.5" y2="56" stroke="rgba(0,0,0,0.35)" strokeWidth="0.9" />

        {/* Intact glowing glass bulb */}
        {!isDark && (
          <g className="bulb-glass">
            <path
              d="M25 59 C20 65, 16 70, 16 79 C16 88.2, 23.2 95.5, 32 95.5 C40.8 95.5, 48 88.2, 48 79 C48 70, 44 65, 39 59 Z"
              fill="url(#bulb-glow)"
              stroke="rgba(169, 54, 42, 0.35)"
              strokeWidth="1"
            />
            {/* Tungsten filament */}
            <path
              d="M28 59 L29 73 L30.8 70 L32 74 L33.2 70 L35 73 L36 59"
              fill="none"
              stroke="#fffdf5"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Specular highlight */}
            <path
              d="M21 73 C20.5 79, 22 85, 26 89"
              fill="none"
              stroke="rgba(255,255,255,0.75)"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Broken / shattered bulb socket in dark mode */}
        {isDark && (
          <g className="bulb-broken">
            {/* Jagged remaining glass rim */}
            <path
              d="M25 59 L22.5 66 L26 63.5 L28.5 68.5 L31.5 64 L34.5 68 L37.5 63.5 L40.5 66.5 L39 59 Z"
              fill="rgba(244, 235, 225, 0.16)"
              stroke="rgba(244, 235, 225, 0.45)"
              strokeWidth="0.9"
              strokeLinejoin="round"
            />
            {/* Snapped dark filament */}
            <path
              d="M28.5 59 L29.5 67.5 M35.5 59 L34 65.5"
              fill="none"
              stroke="#9a8b80"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Animated flying glass shards during shatter */}
        {phase === "shattering" && (
          <g className="bulb-shards">
            <polygon className="shard shard-1" points="20,70 25,68 23,75" />
            <polygon className="shard shard-2" points="39,69 45,72 40,76" />
            <polygon className="shard shard-3" points="28,78 33,76 31,84" />
            <polygon className="shard shard-4" points="17,81 22,80 19,87" />
            <polygon className="shard shard-5" points="41,81 47,83 43,89" />
            <circle className="spark" cx="32" cy="69" r="3" />
          </g>
        )}
      </svg>
    </button>
  );
}
