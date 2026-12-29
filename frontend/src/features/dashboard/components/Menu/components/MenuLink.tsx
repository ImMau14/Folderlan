/**
 * Styled navigation link for the sidebar menu.
 * Uses the project's design tokens (ui-*) for active/hover states.
 */

import { Link } from "react-router-dom"
import { AnimatePresence, motion } from "framer-motion"
import type { IconType } from "react-icons"

interface MenuLinkProps {
  to: string
  icon: IconType
  label: string
  isActive: boolean
  badgeCount?: number
  badgePulse?: boolean
}

export default function MenuLink({
  to,
  icon: Icon,
  label,
  isActive,
  badgeCount = 0,
  badgePulse = false,
}: MenuLinkProps) {
  return (
    <li>
      <Link
        to={to}
        className={`flex w-full items-center gap-3 rounded-xl px-4 py-2.5 font-body text-sm font-medium transition-all duration-200 ${
          isActive
            ? "bg-ui-primary/15 font-semibold text-ui-primary"
            : "text-ui-text-muted hover:bg-ui-front hover:text-ui-text"
        }`}
      >
        <Icon className="h-5 w-5 shrink-0" />
        <span className="flex-1 truncate">{label}</span>
        <AnimatePresence>
          {badgeCount > 0 && (
            <motion.span
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={{ type: "spring", stiffness: 500, damping: 25 }}
              className={`flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 font-body text-[11px] font-bold text-white ${
                badgePulse ? "animate-pulse bg-ui-primary" : "bg-ui-warning"
              }`}
            >
              {badgeCount}
            </motion.span>
          )}
        </AnimatePresence>
      </Link>
    </li>
  )
}
