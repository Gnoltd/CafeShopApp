"use client"

import { cn } from "@/lib/utils"

export type SegmentOption<T extends string> = {
  value: T
  label: string
  disabled?: boolean
  title?: string
  badge?: number
}

const VARIANT_STYLES = {
  tabs: {
    // Stitch redesign: separate bordered buttons; the active one fills brick red.
    container: "grid auto-cols-fr grid-flow-col gap-2.5",
    option:
      "nb-border nb-press relative inline-flex h-11 duration-200 items-center justify-center gap-1.5 rounded-xl bg-card px-3 text-sm font-bold transition-colors",
    activeText: "nb-shadow-sm bg-primary text-primary-foreground",
    inactiveText: "text-card-foreground hover:bg-muted",
  },
  chips: {
    // min-h-11 (44px): the un-bumped py-2 chip only reached ~36px tall,
    // below the WCAG 2.5.5/Apple HIG 44x44 touch-target minimum.
    container: "flex gap-2 overflow-x-auto pt-0.5 pb-1.5 pr-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
    option:
      "nb-border nb-press relative inline-flex min-h-11 duration-200 shrink-0 items-center justify-center gap-1.5 rounded-full bg-muted px-4 py-2 text-sm font-bold whitespace-nowrap transition-colors",
    activeText: "nb-shadow-sm bg-primary text-primary-foreground",
    inactiveText: "text-card-foreground hover:bg-accent/40",
  },
} as const

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  variant = "tabs",
  className,
}: {
  options: SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  /** Unused since the fill cross-fades instead of sliding (the spring overshot across the gaps); kept so call sites don't change. */
  layoutId: string
  variant?: "tabs" | "chips"
  className?: string
}) {
  const styles = VARIANT_STYLES[variant]
  return (
    <div className={cn(styles.container, className)}>
      {options.map((option) => {
        const isActive = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            disabled={option.disabled}
            aria-pressed={isActive}
            title={option.title}
            onClick={() => !option.disabled && onChange(option.value)}
            className={cn(
              styles.option,
              isActive ? styles.activeText : styles.inactiveText,
              option.disabled && "opacity-50"
            )}
          >
            <span className="relative">{option.label}</span>
            {option.badge !== undefined && option.badge > 0 && (
              <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-secondary px-1.5 text-[11px] font-extrabold text-secondary-foreground">
                {option.badge}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
