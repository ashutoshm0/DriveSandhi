interface BrandLogoProps {
  compact?: boolean;
  className?: string;
}

export function BrandLogo({ compact = false, className = '' }: BrandLogoProps) {
  return (
    <div className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg
        width="32"
        height="32"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="32" height="32" rx="9" fill="#0E6F64" />
        <circle cx="12.5" cy="16" r="6" fill="#FFFFFF" fillOpacity="0.92" />
        <circle cx="19.5" cy="16" r="6" fill="#9CE0D6" fillOpacity="0.9" />
        <path
          d="M16 11.1A6 6 0 0 1 16 20.9A6 6 0 0 1 16 11.1Z"
          fill="#0B534B"
        />
      </svg>
      {!compact && (
        <span className="text-[17px] font-bold tracking-[-0.025em] text-[#16211F]">
          DriveSandhi
        </span>
      )}
    </div>
  );
}
