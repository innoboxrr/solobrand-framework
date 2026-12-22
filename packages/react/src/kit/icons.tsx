import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function Svg({ children, ...props }: IconProps): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
      {children}
    </svg>
  );
}

export const CloseIcon = (p: IconProps): JSX.Element => <Svg {...p}><path d="M18 6 6 18M6 6l12 12" /></Svg>;
export const ChevronLeftIcon = (p: IconProps): JSX.Element => <Svg {...p}><path d="m15 18-6-6 6-6" /></Svg>;
export const ChevronRightIcon = (p: IconProps): JSX.Element => <Svg {...p}><path d="m9 18 6-6-6-6" /></Svg>;
export const ChatIcon = (p: IconProps): JSX.Element => <Svg {...p}><path d="M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12z" /></Svg>;
export const MenuIcon = (p: IconProps): JSX.Element => <Svg {...p}><path d="M4 6h16M4 12h16M4 18h16" /></Svg>;
export const SortIcon = ({ direction, ...p }: IconProps & { direction: 'asc' | 'desc' | 'none' }): JSX.Element => (
  <Svg {...p}>
    {direction !== 'desc' && <path d="m7 10 5-5 5 5" opacity={direction === 'none' ? 0.4 : 1} />}
    {direction !== 'asc' && <path d="m7 14 5 5 5-5" opacity={direction === 'none' ? 0.4 : 1} />}
  </Svg>
);
export const InfoIcon = (p: IconProps): JSX.Element => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" /></Svg>;
export const SuccessIcon = (p: IconProps): JSX.Element => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></Svg>;
export const WarningIcon = (p: IconProps): JSX.Element => <Svg {...p}><path d="M12 3 2 20h20L12 3z" /><path d="M12 10v4M12 17h.01" /></Svg>;
export const DangerIcon = (p: IconProps): JSX.Element => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M15 9l-6 6M9 9l6 6" /></Svg>;
export const SunIcon = (p: IconProps): JSX.Element => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
  </Svg>
);
export const MoonIcon = (p: IconProps): JSX.Element => <Svg {...p}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></Svg>;
