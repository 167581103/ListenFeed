import type { SVGProps } from "react";

export type BrandLogoProps = Omit<SVGProps<SVGSVGElement>, "viewBox" | "fill"> & {
  size?: number;
};

export function BrandLogo({ size = 24, ...props }: BrandLogoProps) {
  const accessible = Boolean(props["aria-label"] || props["aria-labelledby"]);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden={accessible ? undefined : true}
      {...props}
    >
      <path
        d="M 23 39 A 27 27 0 1 1 72.53 53.88 L 53.85 82.16 A 13 13 0 0 1 30.01 74.55"
        stroke="currentColor"
        strokeWidth={11}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 41 39 A 9 9 0 1 1 57.51 43.96 L 53.1 50.64 A 12 12 0 0 0 51.61 60.67"
        stroke="currentColor"
        strokeWidth={11}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
