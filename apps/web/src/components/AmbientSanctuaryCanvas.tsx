import { useEffect, useRef } from 'react'

export type AmbientMood = 'obsidian' | 'dusk' | 'emerald' | 'crimson' | 'locked'

interface AmbientSanctuaryCanvasProps {
  mood: AmbientMood
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  phase: number
}

const MOOD_PALETTES: Record<
  AmbientMood,
  { particleRgb: string; orb1: string; orb2: string; speed: number }
> = {
  obsidian: {
    particleRgb: '234, 198, 134',
    orb1: 'rgba(217, 163, 74, 0.09)',
    orb2: 'rgba(82, 114, 168, 0.07)',
    speed: 0.28,
  },
  dusk: {
    particleRgb: '245, 184, 102',
    orb1: 'rgba(235, 146, 58, 0.14)',
    orb2: 'rgba(180, 92, 62, 0.08)',
    speed: 0.34,
  },
  emerald: {
    particleRgb: '110, 231, 183',
    orb1: 'rgba(52, 211, 153, 0.11)',
    orb2: 'rgba(24, 114, 92, 0.09)',
    speed: 0.24,
  },
  crimson: {
    particleRgb: '251, 113, 133',
    orb1: 'rgba(225, 29, 72, 0.14)',
    orb2: 'rgba(190, 75, 45, 0.09)',
    speed: 0.48,
  },
  locked: {
    particleRgb: '148, 163, 184',
    orb1: 'rgba(99, 102, 241, 0.08)',
    orb2: 'rgba(30, 41, 59, 0.14)',
    speed: 0.12,
  },
}

/**
 * Real-time interactive atmospheric dust/ember canvas inspired by cinematic 3D museums
 * and luxury resort twilight transitions. Runs lightweight at 60fps.
 */
export function AmbientSanctuaryCanvas({ mood }: AmbientSanctuaryCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const moodRef = useRef<AmbientMood>(mood)
  moodRef.current = mood

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = (canvas.width = window.innerWidth)
    let height = (canvas.height = window.innerHeight)

    const count = Math.min(70, Math.max(35, Math.floor((width * height) / 26000)))
    const particles: Particle[] = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.4,
      vy: -(Math.random() * 0.35 + 0.08),
      size: Math.random() * 2.1 + 0.7,
      alpha: Math.random() * 0.45 + 0.12,
      phase: Math.random() * Math.PI * 2,
    }))

    const mouse = { x: width * 0.5, y: height * 0.3, active: false }

    const handleResize = () => {
      width = canvas.width = window.innerWidth
      height = canvas.height = window.innerHeight
    }

    const handlePointerMove = (e: PointerEvent) => {
      mouse.x = e.clientX
      mouse.y = e.clientY
      mouse.active = true
    }

    window.addEventListener('resize', handleResize)
    window.addEventListener('pointermove', handlePointerMove, { passive: true })

    let rafId = 0
    let t = 0

    const render = () => {
      t += 0.012
      const pal = MOOD_PALETTES[moodRef.current]
      ctx.clearRect(0, 0, width, height)

      // Soft drifting atmospheric light orbs
      const g1 = ctx.createRadialGradient(
        width * 0.18 + Math.sin(t * 0.4) * 60,
        height * 0.14 + Math.cos(t * 0.3) * 40,
        20,
        width * 0.18,
        height * 0.14,
        Math.max(width, height) * 0.55,
      )
      g1.addColorStop(0, pal.orb1)
      g1.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g1
      ctx.fillRect(0, 0, width, height)

      const g2 = ctx.createRadialGradient(
        width * 0.84 + Math.cos(t * 0.35) * 50,
        height * 0.72 + Math.sin(t * 0.25) * 50,
        20,
        width * 0.84,
        height * 0.72,
        Math.max(width, height) * 0.5,
      )
      g2.addColorStop(0, pal.orb2)
      g2.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g2
      ctx.fillRect(0, 0, width, height)

      // Floating atmospheric motes
      for (const p of particles) {
        p.x += p.vx * pal.speed * 3 + Math.sin(t + p.phase) * 0.14
        p.y += p.vy * pal.speed * 3

        if (mouse.active) {
          const dx = p.x - mouse.x
          const dy = p.y - mouse.y
          const dist = Math.hypot(dx, dy)
          if (dist < 140 && dist > 1) {
            const push = ((140 - dist) / 140) * 0.35
            p.x += (dx / dist) * push
            p.y += (dy / dist) * push
          }
        }

        if (p.y < -12) {
          p.y = height + 12
          p.x = Math.random() * width
        }
        if (p.x < -12) p.x = width + 12
        if (p.x > width + 12) p.x = -12

        const twinkle = 0.65 + 0.35 * Math.sin(t * 2 + p.phase)
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(${pal.particleRgb}, ${(p.alpha * twinkle).toFixed(3)})`
        ctx.fill()
      }

      rafId = requestAnimationFrame(render)
    }

    rafId = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('pointermove', handlePointerMove)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  )
}
