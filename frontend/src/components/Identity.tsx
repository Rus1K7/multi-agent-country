/** Знак и панорама учебной столицы. */
export function Emblem({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path d="M18 1 32 7v12c0 7-7 12-14 16C11 31 4 26 4 19V7Z" stroke="currentColor" strokeWidth="1.7" />
      <path d="M18 6 24 24 18 20 12 24Z" fill="currentColor" />
      <path d="M8 16h4m12 0h4M18 24v4" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="ng-brand">
      <Emblem /> Нордгард
    </span>
  );
}

export function Panorama() {
  return (
    <svg
      viewBox="0 0 680 450"
      className="ng-land"
      preserveAspectRatio="xMidYMax slice"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#102d3c" />
          <stop offset=".65" stopColor="#416674" />
          <stop offset="1" stopColor="#bfcbba" />
        </linearGradient>
        <linearGradient id="water" x2="0" y2="1">
          <stop stopColor="#6a9698" />
          <stop offset="1" stopColor="#164052" />
        </linearGradient>
        <g id="tree">
          <path d="M0 0 -7 17 -4 16 -11 31 -6 29 -15 46 15 46 6 29 11 31 4 16 7 17Z" />
        </g>
        <g id="house">
          <path d="M0 20V4L8-2 16 4V20Z" />
          <path fill="#f3ce95" d="M4 7h2v3H4ZM10 7h2v3h-2Z" />
        </g>
      </defs>
      <path fill="url(#sky)" d="M0 0h680v450H0z" />
      <circle cx="466" cy="174" r="63" fill="#efdbaa" />
      <g stroke="#c7e4eb" strokeWidth=".8" opacity=".3">
        {[86, 110, 134].map((r) => (
          <circle key={r} cx="466" cy="174" r={r} />
        ))}
        <path d="M466 13v244M101 174h534M438 146l56 56M438 202l56-56" />
      </g>
      <path fill="#82a4a8" d="M0 186 91 132 151 174 266 113 393 212 429 200 475 229 598 144 680 182V344H0Z" />
      <path fill="#b5c6bf" d="m171 164 95-51 63 49-46-21 7 12-27-19-41 24 9-12Z" />
      <path
        fill="#426876"
        d="M0 93 47 113 69 143 122 163 266 247 344 219 380 203 451 252 588 176 680 153V350H0Z"
      />
      <path fill="#274f60" d="M0 178 64 211 116 225 205 265 254 271 406 299 536 239 598 215 680 174V350H0Z" />
      <path fill="url(#water)" d="M0 307h680v143H0z" />
      <g fill="#183c4d">
        <path d="M0 239 145 298 215 311 424 308 584 271 680 228v85L0 333Z" />
        <path d="M290 312v-54h14v-22h5v-14h3v14h5v22h16v-6h10c0-22 12-25 16-29l2-19 2 19c4 4 16 7 16 29h10v6h16v-22h5v-14h3v14h5v22h13v54Z" />
        <path d="M278 273h165v8H278z" />
        {Array.from({ length: 16 }, (_, i) => (
          <path key={i} d={'M' + (298 + 8 * i) + ' 286h3v13h-3Z'} fill="#d9c499" />
        ))}
        {Array.from({ length: 19 }, (_, i) => (
          <use
            key={i}
            href="#house"
            x={i < 9 ? 114 + i * 19 : 269 + i * 18}
            y={i < 9 ? 268 + i * 3 : 319 - i * 3}
          />
        ))}
      </g>
      {Array.from({ length: 65 }, (_, i) => (
        <path
          key={i}
          stroke="#b6d6d3"
          opacity=".38"
          d={'M' + ((i * 179) % 660) + ' ' + (324 + ((i * 37) % 120)) + 'h' + (7 + ((i * 19) % 42))}
        />
      ))}
      <path
        fill="#0b2637"
        d="M0 307 94 348 177 370 204 400 340 450H0ZM680 287 581 357 525 398 425 431 384 450h296Z"
      />
      {[0, 1].map((side) => (
        <g key={side} fill="#0b2637" transform={side ? 'translate(680 0) scale(-1 1)' : ''}>
          {Array.from({ length: 29 }, (_, i) => (
            <use
              key={i}
              href="#tree"
              transform={
                'translate(' +
                i * 7 +
                ' ' +
                (218 + i * 5 + Math.sin(i * 21) * 18) +
                ') scale(' +
                (2.6 - i * 0.055) +
                ')'
              }
            />
          ))}
        </g>
      ))}
    </svg>
  );
}
