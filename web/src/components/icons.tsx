import type { ReactNode } from 'react'

/** Line icons from the design system, in the current text colour: 20 and 32 px icons have 2 px
 * strokes, the 16 px ones in badges 1.5 px. */

type IconProps = { size?: number }

function Icon({ size, viewBox, strokeWidth, children }: IconProps & {
  viewBox: number
  strokeWidth: number
  children: ReactNode
}) {
  return (
    <svg
      width={size ?? viewBox}
      height={size ?? viewBox}
      viewBox={`0 0 ${viewBox} ${viewBox}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function MailIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={32} strokeWidth={2}>
      <rect x="4" y="6.667" width="24" height="18.667" rx="2.667" />
      <path d="M5.333 9.333L16 17.333L26.667 9.333" />
    </Icon>
  )
}

export function ArrowLeftIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M15.833 10H4.167" />
      <path d="M9.167 5L4.167 10L9.167 15" />
    </Icon>
  )
}

export function RedrawIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M15.833 10C15.833 13.25 13.25 15.833 10 15.833C6.75 15.833 4.167 13.25 4.167 10C4.167 6.75 6.75 4.167 10 4.167C11.833 4.167 13.417 5 14.5 6.25" />
      <path d="M15 2.917V6.667H11.25" />
    </Icon>
  )
}

export function PlusIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M10 4.167V15.833" />
      <path d="M4.167 10H15.833" />
    </Icon>
  )
}

export function LockIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={16} strokeWidth={1.5}>
      <rect x="3.333" y="7.333" width="9.333" height="6.667" rx="1.333" />
      <path d="M5.333 7.333V5.333C5.333 3.867 6.533 2.667 8 2.667C9.467 2.667 10.667 3.867 10.667 5.333V7.333" />
      <path d="M8 10V11.333" />
    </Icon>
  )
}

export function VerifiedIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={16} strokeWidth={1.5}>
      <path d="M8 2L12.667 4V7.333C12.667 10.333 10.667 12.667 8 14C5.333 12.667 3.333 10.333 3.333 7.333V4L8 2Z" />
      <path d="M6 8L7.333 9.333L10 6.667" />
    </Icon>
  )
}

export function VoidIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={16} strokeWidth={1.5}>
      <circle cx="8" cy="8" r="6" />
      <path d="M3.733 3.733L12.267 12.267" />
    </Icon>
  )
}

/** The 16 px redraw arrow for badges (``RedrawIcon`` is the 20 px one for buttons). */
export function RedrawSmallIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={16} strokeWidth={1.5}>
      <path d="M12.667 8C12.667 10.6 10.6 12.667 8 12.667C5.4 12.667 3.333 10.6 3.333 8C3.333 5.4 5.4 3.333 8 3.333C9.467 3.333 10.733 4 11.6 5" />
      <path d="M12 2.333V5.333H9" />
    </Icon>
  )
}

/** An entry ticket: the Event Pass. */
export function TicketIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={16} strokeWidth={1.5}>
      <path d="M2.667 4.667C2.667 4.267 2.933 4 3.333 4H12.667C13.067 4 13.333 4.267 13.333 4.667V6.667C12.6 6.667 12 7.267 12 8C12 8.733 12.6 9.333 13.333 9.333V11.333C13.333 11.733 13.067 12 12.667 12H3.333C2.933 12 2.667 11.733 2.667 11.333V9.333C3.4 9.333 4 8.733 4 8C4 7.267 3.4 6.667 2.667 6.667V4.667Z" />
      <path d="M9.333 5.333V6" />
      <path d="M9.333 7.667V8.333" />
      <path d="M9.333 10V10.667" />
    </Icon>
  )
}

export function ChevronDownIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M5 7.917L10 12.917L15 7.917" />
    </Icon>
  )
}

export function InfoIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 9.167V13.75" />
      <path d="M10 6.25V6.26" />
    </Icon>
  )
}

/** The tick in checkboxes and done steps. */
export function TickIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={16} strokeWidth={2}>
      <path d="M3.333 8.333L6.667 11.333L12.667 5" />
    </Icon>
  )
}

export function UploadIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={32} strokeWidth={2}>
      <path d="M16 20V5.333" />
      <path d="M9.333 12L16 5.333L22.667 12" />
      <path d="M6.667 26.667H25.333" />
    </Icon>
  )
}

export function FileIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M5.833 3H11.667L15.833 7.167V17.167C15.833 17.667 15.5 18 15 18H5.833C5.333 18 5 17.667 5 17.167V3.833C5 3.333 5.333 3 5.833 3Z" />
      <path d="M11.667 3V7.167H15.833" />
    </Icon>
  )
}

export function SearchIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <circle cx="9.167" cy="9.167" r="5.833" />
      <path d="M13.333 13.333L17.083 17.083" />
    </Icon>
  )
}

export function DownloadIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M10 3.333V12.5" />
      <path d="M5.833 8.333L10 12.5L14.167 8.333" />
      <path d="M4.167 16.667H15.833" />
    </Icon>
  )
}

/** A warning triangle, for a check that needs attention. */
export function WarningIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={24} strokeWidth={2}>
      <path d="M10.3 4.5C11 3.2 13 3.2 13.7 4.5L20.7 17C21.4 18.3 20.5 20 19 20H5C3.5 20 2.6 18.3 3.3 17L10.3 4.5Z" />
      <path d="M12 9V13" />
      <path d="M12 16.5V16.51" />
    </Icon>
  )
}

/** A screen on a stand: the presenter window on the projector. */
export function ProjectorIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <rect x="2.5" y="3.333" width="15" height="10" rx="1.667" />
      <path d="M10 13.333V16.667" />
      <path d="M6.667 16.667H13.333" />
    </Icon>
  )
}

/** A medal, marking a winner. */
export function WinnerIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <circle cx="10" cy="7.5" r="4.167" />
      <path d="M7.5 10.833L6.667 17.5L10 15.833L13.333 17.5L12.5 10.833" />
    </Icon>
  )
}

/** A tick in a button (``TickIcon`` is the 16 px one in checkboxes and the stepper). */
export function CheckIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M4.167 10.833L7.5 14.167L15.833 5.833" />
    </Icon>
  )
}

/** Three lines: the phone menu of the public pages, closed. */
export function MenuIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M3.333 5H16.667" />
      <path d="M3.333 10H16.667" />
      <path d="M3.333 15H16.667" />
    </Icon>
  )
}

export function CloseIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M5 5L15 15" />
      <path d="M15 5L5 15" />
    </Icon>
  )
}

/** Two sheets, for copying a value. */
export function CopyIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <rect x="7.5" y="7.5" width="9.167" height="9.167" rx="1.667" />
      <path d="M12.5 7.5V5A1.667 1.667 0 0 0 10.833 3.333H5A1.667 1.667 0 0 0 3.333 5V10.833A1.667 1.667 0 0 0 5 12.5H7.5" />
    </Icon>
  )
}

/** An arrow out of a tray: sharing a result. */
export function ShareIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M10 2.5V12.5" />
      <path d="M6.667 5.833L10 2.5L13.333 5.833" />
      <path d="M4.167 10V15.833C4.167 16.333 4.5 16.667 5 16.667H15C15.5 16.667 15.833 16.333 15.833 15.833V10" />
    </Icon>
  )
}

/** A ball dropping into a bowl: a draw being re-run. */
export function DrawIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M2.917 9.167H4.583C4.583 13.75 7 16.667 10 16.667C13 16.667 15.417 13.75 15.417 9.167H17.083" />
      <circle cx="10" cy="5.833" r="2.5" />
    </Icon>
  )
}

/** The theme toggle's icons (Brand → Iconography): a sun in dark, a moon in light. */
export function SunIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={32} strokeWidth={2}>
      <circle cx="16" cy="16" r="5.333" />
      <path d="M16 2.667V5.333M16 26.667V29.333M6.573 6.573L8.453 8.453M23.547 23.547L25.427 25.427M2.667 16H5.333M26.667 16H29.333M8.453 23.547L6.573 25.427M25.427 6.573L23.547 8.453" />
    </Icon>
  )
}

export function MoonIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={32} strokeWidth={2}>
      <path d="M16 4C12.687 7.314 12.687 12.686 16 16C19.313 19.314 24.687 19.314 28 16C28 22.627 22.627 28 16 28C9.373 28 4 22.627 4 16C4 9.373 9.373 4 16 4Z" />
    </Icon>
  )
}

/** The public random number: a hash sign in a ring. */
export function RandomNumberIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={32} strokeWidth={2}>
      <circle cx="16" cy="16" r="12" />
      <path d="M14 10L12.667 22M19.333 10L18 22M10 14H22M10 18H22" />
    </Icon>
  )
}

/** A batch: winners drawn together, as balls in a capsule. */
export function BatchIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={32} strokeWidth={2}>
      <rect x="3.333" y="9.333" width="25.333" height="13.333" rx="6.667" />
      <circle cx="10" cy="16" r="2.4" />
      <circle cx="16" cy="16" r="2.4" />
      <circle cx="22" cy="16" r="2.4" />
    </Icon>
  )
}

export function QrIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={32} strokeWidth={2}>
      <rect x="5.333" y="5.333" width="8" height="8" rx="1.333" />
      <rect x="18.667" y="5.333" width="8" height="8" rx="1.333" />
      <rect x="5.333" y="18.667" width="8" height="8" rx="1.333" />
      <path d="M18.667 18.667H21.333V21.333M26.667 18.667V21.333M18.667 26.667H21.333M24.667 24.667H26.667V26.667" />
    </Icon>
  )
}

export function PauseIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M7 4.5V15.5M13 4.5V15.5" />
    </Icon>
  )
}

export function PlayIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox={20} strokeWidth={2}>
      <path d="M6.5 4.5V15.5L15.5 10L6.5 4.5Z" />
    </Icon>
  )
}
