/// <reference types="vite/client" />
import React, { useState } from 'react';
import { Lock } from 'lucide-react';

interface AvatarProps {
  src?: string;
  alt: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  rounded?: 'full' | 'lg';
  locked?: boolean;
  running?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-6 h-6',
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  lg: 'w-12 h-12',
  xl: 'w-16 h-16',
};

function MonochromeFallbackSvg({ alt }: { alt: string }) {
  const initial = (alt || '?').replace(/^@/, '').slice(0, 1);
  return (
    <svg
      viewBox="0 0 64 64"
      className="w-full h-full bg-white text-[#0A0A0B]"
      aria-hidden="true"
    >
      <circle cx="32" cy="24" r="11" fill="none" stroke="#0A0A0B" strokeWidth="3.5" />
      <path
        d="M14 54 C14 41, 50 41, 50 54"
        fill="none"
        stroke="#0A0A0B"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <text
        x="32"
        y="28"
        textAnchor="middle"
        fontSize="12"
        fontWeight="800"
        fill="#0A0A0B"
      >
        {initial}
      </text>
    </svg>
  );
}

export const Avatar: React.FC<AvatarProps> = ({
  src,
  alt,
  size = 'md',
  rounded = 'full',
  locked = false,
  running = false,
  className = '',
}) => {
  const [failedSrc, setFailedSrc] = useState<string>();
  const imageSrc = src?.startsWith('/avatars/')
    ? import.meta.env.BASE_URL + src.slice(1)
    : src;

  const shapeClass = rounded === 'full' ? 'rounded-full' : 'rounded-xl';

  return (
    <div className={`relative inline-flex shrink-0 ${SIZE_MAP[size]} ${className}`}>
      <div
        className={`w-full h-full overflow-hidden bg-white border-2 border-[#0A0A0B] ring-[1.5px] ring-[#F4F4F5] ${shapeClass} flex items-center justify-center ${
          running ? 'ring-2 ring-white shadow-[0_0_0_3px_rgba(255,255,255,0.22)]' : ''
        }`}
      >
        {imageSrc && failedSrc !== imageSrc ? (
          <img
            key={imageSrc}
            src={imageSrc}
            alt={alt}
            onError={() => setFailedSrc(imageSrc)}
            className="w-full h-full object-cover select-none"
            draggable={false}
          />
        ) : (
          <MonochromeFallbackSvg alt={alt} />
        )}
      </div>
      {locked && (
        <span
          title="仅手动 @ 唤醒"
          className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#0A0A0B] border-[1.5px] border-white flex items-center justify-center text-white"
        >
          <Lock className="w-2.5 h-2.5" />
        </span>
      )}
    </div>
  );
};
