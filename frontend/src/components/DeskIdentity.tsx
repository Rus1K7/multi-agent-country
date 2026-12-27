import type { CSSProperties } from 'react';
import { DEMO_SEATS } from '../lib/seats';

// Один и тот же знак виден при выборе кабинета, передаче плана и в самом кабинете.
const emblems: Record<string, [string, string]> = {
  minfin: ['#2155b5', 'M2 9h20L12 3 2 9Zm3 3v6m4.5-6v6m5-6v6m4.5-6v6M2 21h20'],
  minnauki: [
    '#7142ad',
    'M5 4c-6 6 10 20 14 16C25 14 9 0 5 4Zm14 0C13-1 0 15 5 20c6 4 20-11 14-16ZM11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  ],
  minzdrav: ['#006f65', 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3Z'],
  kontrol: ['#a64219', 'M12 2 3.5 5v6q0 7 8.5 11 8.5-4 8.5-11V5L12 2ZM8 12l3 3 5-6'],
  ministr: ['#343868', 'm4 16 13-13 4 4L8 20l-5 1 1-5Zm10-10 4 4M13 21h8'],
  kazna: ['#09607d', 'M3 4h18v16H3zM6 20v2m12-2v2M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0Zm4-4v3m-3 4 2-2m4 2-2-2'],
  pravo: ['#91365b', 'M2 21h20M4 17h16M6 17v-6m6 6v-6m6 6v-6M3 11h18q-9-13-18 0ZM12 5V2'],
  parlament: ['#5b457a', 'M2 20h20M4 17v-7l8-5 8 5v7M8 17v-5m4 5v-5m4 5v-5M12 5V2h5'],
  minobr: ['#356493', 'm2 10 10-5 10 5-10 5-10-5Zm4 2v5q6 5 12 0v-5m4-2v7'],
  mintrud: ['#705341', 'M3 7h18v13H3zM9 7V4h6v3M3 11q9 5 18 0m-9 2v3'],
  cb: ['#2b566e', 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0ZM9 15l6-6m-6 0h.2m5.8 6h.2'],
  sud: ['#6a4c67', 'M12 3v18m-5 0h10M4 6h16M5 6l-4 9q4 4 8 0L5 6Zm14 0-4 9q4 4 8 0l-4-9Z'],
  sever: ['#345d8d', 'm3 20 7-16 5 11 3-6 4 11H3Zm4-9 3 2 3-2'],
  yug: ['#9a5521', 'M2 18h20m-16 3h12M6 18a6 6 0 0 1 12 0m-6-10V4m7 6 2-3M5 10 3 7'],
  fond: ['#286546', 'M4 20h16M5 16v-3m7 3V9m7 7V4M4 8l7-5'],
  mchs: ['#983346', 'M4 17h16l-2-8a6 6 0 0 0-12 0l-2 8ZM3 21h18M10 8l-1 5'],
};

export const deskOf = (login: string) => DEMO_SEATS.find((desk) => desk.login === login);

export function deskColor(login: string) {
  return { '--desk': emblems[login]?.[0] ?? '#285670' } as CSSProperties;
}

export function DeskIcon({ login }: { login: string }) {
  return (
    <span className="desk-icon" style={deskColor(login)} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path d={emblems[login]?.[1] ?? emblems.minfin[1]} />
      </svg>
    </span>
  );
}

/** Силуэт столицы окрашен в цвет кабинета. */
export function City() {
  return (
    <svg
      className="desk-city"
      viewBox="0 0 700 100"
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      fill="currentColor"
    >
      <path
        opacity=".07"
        d="M0 100 109 53 130 58 194 24 229 39 250 35 339 80 385 65 452 66 532 33 560 43 590 41 700 100Z"
      />
      <path opacity=".11" d="M15 100 174 59 203 71 305 31 406 79 458 52 486 62 521 50 640 100Z" />
      <path
        opacity=".13"
        d="M79 100v-4h97V80h11v-6h10v22h19V65h18v31h8V80h30v16h24V60h12v-8h8v8h14v36h76V78h10v-8h22v26h19V66h16v30h10V81h42v15h51v4Z"
      />
      <g fill="none" stroke="currentColor" strokeWidth="1.6" opacity=".34">
        <path d="M145 99h417M258 96V70h82v26m-86-27 44-14 41 12m-67 8v18m11-18v18m11-18v18m11-18v18m11-18v18m11-18v18m12 3V57h61v39m-67-39 36-14 37 14m-61-5q0-24 24-24t24 24m-46 10h45m-45 30h45m-40-26v22m9-22v22m9-22v22m9-22v22m9-22v22M369 28V5l17 4-17 5m31 82V70h85v26m-85-29 43-12 46 14m-75 6v18m11-18v18m11-18v18m11-18v18m11-18v18m11-18v18" />
      </g>
    </svg>
  );
}
