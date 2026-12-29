export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-outline' | 'danger-ghost'
export type ButtonSize = 'default' | 'small' | 'large'

/** The classes for a button, also for links that look like one (``<Link className=…>``). */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'default'): string {
  return ['button', `button--${variant}`, size !== 'default' && `button--${size}`].filter(Boolean).join(' ')
}
