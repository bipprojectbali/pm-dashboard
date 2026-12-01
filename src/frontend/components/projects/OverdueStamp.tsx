import { useId } from 'react'
import classes from './OverdueStamp.module.css'

const STAR_ANGLES = [-60, -30, 30, 60, 120, 150, 210, 240]

// Rubber-stamp status mark for locked projects. Pure SVG, colours via
// currentColor so the CSS module owns the theme. The parent must be
// `position: relative`; the stamp never intercepts pointer events.
export function OverdueStamp({ size }: { size: 'card' | 'row' }) {
  const id = useId()
  const grunge = `${id}-grunge`
  return (
    <div role="img" aria-label="Overdue — project locked" className={`${classes.stamp} ${classes[size]}`}>
      <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
        <defs>
          {/* Speckled erosion: noise thresholded into an alpha mask. */}
          <filter id={grunge} x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n" />
            <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -9 5.2" result="m" />
            <feComposite in="SourceGraphic" in2="m" operator="in" />
          </filter>
        </defs>
        <g filter={`url(#${grunge})`} fill="none" stroke="currentColor">
          <circle cx="100" cy="100" r="92" strokeWidth="7" />
          <circle cx="100" cy="100" r="78" strokeWidth="3" />
          {STAR_ANGLES.map((a) => (
            <text
              key={a}
              x="100"
              y="100"
              fill="currentColor"
              stroke="none"
              fontSize="16"
              textAnchor="middle"
              dominantBaseline="central"
              transform={`rotate(${a} 100 100) translate(0 -64)`}
            >
              ★
            </text>
          ))}
          <g transform="rotate(-12 100 100)">
            <rect x="14" y="74" width="172" height="52" strokeWidth="4" fill="rgba(255,255,255,0.0)" />
            <rect x="20" y="80" width="160" height="40" strokeWidth="1.5" />
            <text
              x="100"
              y="101"
              fill="currentColor"
              stroke="none"
              fontSize="34"
              fontWeight="900"
              letterSpacing="3"
              textAnchor="middle"
              dominantBaseline="central"
              fontFamily="Impact, 'Arial Black', sans-serif"
            >
              OVERDUE
            </text>
          </g>
        </g>
      </svg>
    </div>
  )
}
