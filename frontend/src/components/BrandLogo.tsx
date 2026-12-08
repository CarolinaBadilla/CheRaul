interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  variant?: "dark" | "light";
  subtitle?: string;
  showWordmark?: boolean;
  surfaceColor?: string;
}

export function BrandIsotype({
  className = "h-10 w-10",
  withBadge = false,
  cutoutColor = "#0B0D11",
}: {
  className?: string;
  withBadge?: boolean;
  cutoutColor?: string;
}) {
  const haloColor = withBadge ? "#0B0D11" : cutoutColor;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${className} bg-transparent`}
      aria-hidden="true"
    >
      {withBadge && <rect width="64" height="64" rx="14" fill="#0B0D11" />}
      {/* Burbuja de chat redondeada con pico inferior izquierdo */}
      <path
        d="M19 27H42.5C47.75 27 52 31.25 52 36.5V42C52 47.25 47.75 51.5 42.5 51.5H23.5L12.2 57.8C11.1 58.4 9.85 57.35 10.3 56.15L13.4 48.2C11.05 46.5 9.5 44.1 9.5 42V36.5C9.5 31.25 13.75 27 19 27Z"
        stroke="#F5F3EA"
        strokeWidth="3.8"
        strokeLinejoin="round"
      />
      {/* Dos ojos verticales */}
      <rect x="24" y="34.5" width="4" height="9.5" rx="2" fill="#F5F3EA" />
      <rect x="34" y="34.5" width="4" height="9.5" rx="2" fill="#F5F3EA" />

      {/* Casco de seguridad industrial inclinado */}
      <g transform="rotate(-12 30 23)">
        <path
          d="M10.5 25.8H48.5"
          stroke={haloColor}
          strokeWidth="6.2"
          strokeLinecap="round"
        />
        <path
          d="M15 24.5C15 15.2 21.4 9.5 29.8 9.5C38.2 9.5 44.6 15.2 44.6 24.5H15Z"
          fill="#A3F700"
        />
        <path
          d="M27.3 9.7C27.3 8.2 28.4 7.2 29.8 7.2C31.2 7.2 32.3 8.2 32.3 9.7V18.2H27.3V9.7Z"
          fill="#A3F700"
        />
        <path
          d="M26.8 11.2V18.5M32.8 11.2V18.5"
          stroke={haloColor}
          strokeWidth="1.35"
          strokeLinecap="round"
        />
        <rect x="10.2" y="23.2" width="38.8" height="4.2" rx="2.1" fill="#A3F700" />
      </g>

      {/* Tres líneas de destello/alerta arriba a la derecha */}
      <path
        d="M48.5 13.2L52.8 7.8M52.5 18.2L59 15.6M52.8 23.8L58.8 24.2"
        stroke="#A3F700"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function BrandLogo({
  size = "md",
  variant = "dark",
  subtitle,
  showWordmark = true,
  surfaceColor = "#0B0D11",
}: BrandLogoProps) {
  const iconSize =
    size === "lg"
      ? "h-14 w-14"
      : size === "sm"
      ? "h-10 w-10"
      : "h-12 w-12";

  const wordmarkSize =
    size === "lg"
      ? "text-3xl sm:text-4xl"
      : size === "sm"
      ? "text-xl"
      : "text-2xl";

  const underlineHeight =
    size === "lg" ? "h-2.5" : size === "sm" ? "h-1.5" : "h-2";

  const isLight = variant === "light";

  return (
    <div className="flex items-center gap-2.5 bg-transparent">
      <BrandIsotype
        className={`${iconSize} shrink-0`}
        withBadge={isLight}
        cutoutColor={surfaceColor}
      />

      {showWordmark && (
        <div className="flex flex-col">
          <div
            className={`inline-flex items-baseline gap-1.5 font-black italic leading-none tracking-tight ${wordmarkSize}`}
          >
            <span className={isLight ? "text-[#0B0D11]" : "text-[#F5F3EA]"}>
              Che,
            </span>
            <span className="relative inline-block pb-1">
              <span className={isLight ? "text-[#0B0D11]" : "text-[#A3F700]"}>
                Raúl
              </span>
              <svg
                viewBox="0 0 110 14"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                preserveAspectRatio="none"
                className={`absolute -bottom-0.5 left-0 w-full ${underlineHeight}`}
                aria-hidden="true"
              >
                <path
                  d="M2 10.5C30 3.2 76 2.2 108 8.2"
                  stroke="#A3F700"
                  strokeWidth="4.2"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </div>

          {subtitle && (
            <p
              className={`mt-1 text-sm font-medium ${
                isLight ? "text-gray-600" : "text-[#9CA3AF]"
              }`}
            >
              {subtitle}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
