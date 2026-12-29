import { useRef, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'

interface TiltGlassCardProps {
  children: ReactNode
  className?: string
  glowColor?: string
  maxTilt?: number
}

/**
 * Interactive 3D perspective glass monolith with specular cursor spotlight.
 */
export function TiltGlassCard({
  children,
  className = '',
  glowColor = 'rgba(245, 190, 100, 0.16)',
  maxTilt = 5,
}: TiltGlassCardProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, mx: 50, my: 50, hovered: false })

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!ref.current) return
    const rect = ref.current.getBoundingClientRect()
    const px = (e.clientX - rect.left) / rect.width
    const py = (e.clientY - rect.top) / rect.height
    setTilt({
      rx: (0.5 - py) * maxTilt * 2,
      ry: (px - 0.5) * maxTilt * 2,
      mx: px * 100,
      my: py * 100,
      hovered: true,
    })
  }

  const handleLeave = () => {
    setTilt((prev) => ({ ...prev, rx: 0, ry: 0, hovered: false }))
  }

  return (
    <motion.div
      ref={ref}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      animate={{
        rotateX: tilt.rx,
        rotateY: tilt.ry,
      }}
      transition={{ type: 'spring', stiffness: 220, damping: 24, mass: 0.6 }}
      style={{ transformStyle: 'preserve-3d', perspective: 1000 }}
      className={`glass-panel relative overflow-hidden rounded-3xl ${className}`}
    >
      {/* Dynamic specular light follow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: tilt.hovered ? 1 : 0,
          background: `radial-gradient(420px circle at ${tilt.mx}% ${tilt.my}%, ${glowColor}, transparent 65%)`,
        }}
      />
      <div className="relative z-10">{children}</div>
    </motion.div>
  )
}
