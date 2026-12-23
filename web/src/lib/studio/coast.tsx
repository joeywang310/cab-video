// Original vector scenery for the starter project. All movement is frame driven.
const wave=(value:number)=>Number(Math.sin(value).toFixed(7))
const palettes = {
  dawn: ['#b97e91', '#ffbd89', '#ffe4a9', '#916e82', '#584361', '#16384a'],
  day: ['#387ba2', '#93d2d5', '#fff4c8', '#4d93a0', '#22566d', '#103b50'],
  night: ['#0f1839', '#424575', '#f79979', '#494778', '#26335c', '#101e39'],
}
export function Coast({ image, frame = 0 }: { image: string; frame?: number }) {
  const [top, mid, low, far, near, ink] = palettes[image as keyof typeof palettes] ?? palettes.dawn
  const night = image === 'night'
  const day = image === 'day'
  const x = day ? 450 : night ? 940 : 795
  const y = night ? 428 : day ? 510 : 648
  const id = image
  return (
    <svg viewBox="0 0 1440 1440" preserveAspectRatio="xMidYMid slice" width="100%" height="100%">
      <defs>
        <linearGradient id={id + 'sky'} x2="0" y2="1">
          <stop stopColor={top} />
          <stop offset=".71" stopColor={mid} />
          <stop offset="1" stopColor={low} />
        </linearGradient>
        <linearGradient id={id + 'sea'} x2="0" y2="1">
          <stop stopColor={mid} />
          <stop offset=".4" stopColor={far} />
          <stop offset="1" stopColor={ink} />
        </linearGradient>
        <radialGradient id={id + 'glow'}>
          <stop stopColor="#fff3b8" />
          <stop offset="1" stopColor="#fff1ad" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M0 0H1440V810H0Z" fill={'url(#' + id + 'sky)'} />
      {night &&
        Array.from({ length: 90 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 893) % 1440}
            cy={(i * 187) % 570}
            r={(i % 3) + 0.5}
            fill="white"
            opacity={0.55 + 0.4 * wave(i + frame / 20)}
          />
        ))}
      <circle cx={x} cy={y} r="280" fill={'url(#' + id + 'glow)'} opacity=".52" />
      <circle cx={x} cy={y} r={day ? 58 : 100} fill="#fff7d0" />
      {!night && (
        <g fill="#fffae8" opacity=".58" transform={`translate(${frame * 0.32} 0)`}>
          <path d="M130 510q63-38 133-23 96-84 179-12 66-8 114 25l152 10Z" />
          <path d="M811 370q81-34 121-25 47-66 106-37 54-28 123 38l160 24Z" />
        </g>
      )}
      <path fill={far} d="M0 606 240 700 349 634 519 723 680 779 790 808 1090 668 1154 674 1350 510 1440 500V840H0Z" />
      <path fill={near} d="M0 645 210 671 398 761 620 817H778L950 774 1111 710 1230 730 1440 585V840H0Z" />
      <path d="M0 810H1440V1440H0Z" fill={'url(#' + id + 'sea)'} />
      {Array.from({ length: 100 }, (_, i) => (
        <rect
          key={i}
          x={x + wave(i * 41 + frame * 0.03) * (22 + i * 1.5) - i * 0.55}
          y={813 + i * 4.7}
          width={15 + i * 0.97}
          height={2 + (i % 5)}
          rx="3"
          opacity={0.7 - i * 0.006}
          fill="#fff2bc"
        />
      ))}
      {Array.from({ length: 72 }, (_, i) => (
        <path
          key={i}
          stroke="#fff"
          strokeWidth={2 + (i % 4)}
          opacity=".24"
          d={`M${((i * 523) % 1440) + wave(frame * 0.04 + i) * 12} ${820 + ((i * 37) % 540)}h${24 + (i % 11) * 6}`}
        />
      ))}
      {day ? (
        <g transform={`translate(${797 - frame * 0.65} ${918 + wave(frame / 12) * 4})`}>
          <path d="M-125 0H92L64 28H-87Z" fill={ink} />
          <path d="M-10-257V-14H-118Q-44-75-10-257M0-224V-14H81Z" fill="#fff6da" />
          <path d="M-10-255l-55 16 55 12" fill="#e66542" />
        </g>
      ) : (
        <g transform={`translate(${night ? 546 : 596} 0)`}>
          <path d="M-57 789-30 566H30L57 789Z" fill="#fff0cb" />
          <path d="M-57 789-30 566H-6L-12 789Z" fill={near} />
          <path
            fill={ink}
            d="M-43 565V547H-28V494H28V547H43V565ZM-42 494 0 453 42 494ZM-6 645h12v28H-6ZM-7 728h18v44H-7Z"
          />
          <path d="M-19 505H19V538H-19Z" fill="#fff5a1" />
          {night && <path d="M0 520 670 390V576Z" fill="#fff7b4" opacity={0.16 + 0.09 * Math.cos(frame * 0.06)} />}
          <path d="M-700 640-383 693-277 712-145 755-84 742 73 777 155 841 239 858 250 897-700 997Z" fill={ink} />
        </g>
      )}
      {!night &&
        [0, 1, 2].map((i) => (
          <path
            key={i}
            transform={`translate(${665 + 66 * i + frame * 0.6} ${420 + (i % 2) * 60}) scale(${1 - i * 0.18})`}
            d="M-32-8Q-9-8 0 6Q14-15 33-15Q10-10 0 14Q-11-4-32-8"
            fill={ink}
          />
        ))}
      <path
        d="M0 1120 185 1195 401 1230 645 1440H0ZM1440 941 1277 1023 1024 1125 953 1192 721 1274 515 1440H1440Z"
        fill={ink}
      />
    </svg>
  )
}
