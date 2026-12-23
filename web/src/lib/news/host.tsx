import type { Line } from './model'

// Drawn in layers so expression, speech and idle movement share the video clock.
export function Host({ frame, mood, talking }: { frame: number; mood: Line['mood']; talking: boolean }) {
  const blink = frame % 91 < 4
  const smile = mood === 'happy',
    wow = mood === 'wow',
    think = mood === 'think'
  const mouth = talking ? 4 + Math.abs(Math.sin(frame * 0.48)) * 11 : 3
  const dark = '#243748',
    orange = '#f59442',
    cream = '#fff2d6'
  return (
    <svg viewBox="0 0 300 366" width="100%" height="100%">
      <ellipse cx="153" cy="338" rx="122" ry="13" fill="#0c283a" opacity=".12" />
      <path d="M221 315Q295 318 270 252T286 199" stroke={orange} strokeWidth="32" fill="none" strokeLinecap="round" />
      <path d="M85 328V268Q84 211 148 211Q216 211 216 272V328Z" fill="#136a69" stroke={dark} strokeWidth="6" />
      <path d="M115 236L149 285 184 236" fill={cream} />
      <path d="M155 268l13 49-19 16-18-16 13-49" fill="#fd774d" />
      <g
        transform={`translate(0 ${Math.sin(frame * 0.113) * 4 - (wow ? 5 : 0)}) rotate(${think ? -8 : Math.sin(frame * 0.065) * 2} 150 196)`}
      >
        <path d="M54 131Q15 1 56 20L113 67H187L244 20Q285 1 246 131" fill={orange} stroke={dark} strokeWidth="7" />
        <path d="M51 45L89 82 56 105M249 45L211 82 244 105" fill="#fc846d" />
        <rect x="32" y="62" width="236" height="185" rx="88" fill={orange} stroke={dark} strokeWidth="7" />
        <path d="M123 66l9 22 6-23 12 33 12-33 6 23 8-22" fill="#ba542f" />
        <path
          d="M42 177Q58 131 95 157Q131 176 149 145Q170 176 205 157Q246 134 258 177Q250 246 152 244Q60 246 42 177"
          fill={cream}
        />
        <path d="M34 157C7 12 289 12 266 157" fill="none" stroke={dark} strokeWidth="14" />
        {[0, 1].map((side) => (
          <g key={side} transform={side ? 'translate(300 0) scale(-1 1)' : ''}>
            <rect x="16" y="121" width="36" height="82" rx="18" fill="#228987" stroke={dark} strokeWidth="7" />
            <path
              d={wow ? 'M83 110Q95 94 114 106' : 'M86 114Q98 106 111 112'}
              stroke={dark}
              strokeWidth="6"
              fill="none"
              strokeLinecap="round"
            />
            {blink || smile ? (
              <path d="M81 151Q98 132 116 151" fill="none" stroke={dark} strokeWidth="8" strokeLinecap="round" />
            ) : (
              <>
                <ellipse cx={think ? 92 : 98} cy="145" rx={wow ? 20 : 15} ry={wow ? 25 : 20} fill={dark} />
                <circle cx="92" cy="138" r="6" fill="white" />
              </>
            )}
            <ellipse cx="80" cy="179" rx="15" ry="7" fill="#fb9478" />
          </g>
        ))}
        <path d="M141 166Q150 159 159 166L150 176Z" fill={dark} />
        <ellipse cx="150" cy="194" rx={wow ? 10 : 15} ry={mouth} fill={dark} />
        <path d="M31 198Q44 230 105 214" stroke={dark} strokeWidth="7" fill="none" />
        <rect x="95" y="201" width="37" height="21" rx="11" fill={dark} />
      </g>
      <rect x="29" y="322" width="242" height="17" rx="8" fill={dark} />
      {[80, 220].map((x) => (
        <ellipse key={x} cx={x} cy="317" rx="26" ry="16" fill={cream} stroke={dark} strokeWidth="5" />
      ))}
    </svg>
  )
}
