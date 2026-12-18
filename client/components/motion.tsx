import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Platform, View } from "react-native";

const useNativeDriver = Platform.OS !== "web";

interface RotateProps {
  children: ReactNode;
  /** Rotated to `degrees` when true, back to 0 when false. */
  active: boolean;
  degrees?: number;
  durationMs?: number;
}

/**
 * Turns its child between two angles.
 *
 * Built for disclosure arrows. Swapping a chevron-up glyph for a chevron-down
 * one tells the reader the state changed but not which way it went; rotating
 * the same mark shows the direction, which is the whole point of the control.
 */
export function Rotate({ children, active, degrees = 180, durationMs = 180 }: RotateProps) {
  const progress = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: active ? 1 : 0,
      duration: durationMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver,
    });
    animation.start();
    return () => {
      animation.stop();
    };
  }, [active, durationMs, progress]);

  const rotate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", `${degrees}deg`],
  });

  return <Animated.View style={{ transform: [{ rotate }] }}>{children}</Animated.View>;
}

interface PopProps {
  children: ReactNode;
  /** Each new truthy value fires one pop. */
  trigger: unknown;
  depth?: number;
  durationMs?: number;
}

/**
 * Scales its child up and back once, when `trigger` changes.
 *
 * Confirmation for an action whose result is invisible — copying to the
 * clipboard produces no change on screen, so the only feedback is the control
 * reacting. A single pop reads as acknowledgement; a loop would read as a
 * pending state.
 */
export function Pop({ children, trigger, depth = 1.35, durationMs = 260 }: PopProps) {
  const scale = useRef(new Animated.Value(1)).current;
  const previous = useRef(trigger);

  useEffect(() => {
    // Skip the first render: nothing has happened yet to acknowledge.
    if (previous.current === trigger) return;
    previous.current = trigger;
    if (!trigger) {
      scale.setValue(1);
      return;
    }
    const animation = Animated.sequence([
      Animated.timing(scale, {
        toValue: depth,
        duration: durationMs * 0.35,
        easing: Easing.out(Easing.quad),
        useNativeDriver,
      }),
      Animated.spring(scale, {
        toValue: 1,
        friction: 4,
        tension: 180,
        useNativeDriver,
      }),
    ]);
    animation.start();
    return () => {
      animation.stop();
    };
  }, [trigger, depth, durationMs, scale]);

  return <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>;
}

interface GlowProps {
  children: ReactNode;
  color: string;
  /** Diameter of the halo. Sized past the child so the edge stays soft. */
  size: number;
  active?: boolean;
  durationMs?: number;
}

/**
 * Breathes a soft halo behind its child.
 *
 * Used on the step the model is writing now. The marker itself stays a plain
 * circle, so the state is carried by light around it rather than by a second
 * symbol competing with the finished steps' ticks. The halo is absolutely
 * positioned and therefore never affects the row's height.
 */
export function Glow({ children, color, size, active = true, durationMs = 1800 }: GlowProps) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: durationMs / 2,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: durationMs / 2,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [active, durationMs, pulse]);

  const opacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.1, 0.34],
  });
  const scale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.8, 1.25],
  });

  return (
    <View style={{ alignItems: "center", justifyContent: "center" }}>
      {active ? (
        <Animated.View
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity,
            transform: [{ scale }],
          }}
        />
      ) : null}
      {children}
    </View>
  );
}

/**
 * Spring configuration for the Expressive Jelly Pop-In on newly sent user
 * messages: launches upward out of the composer bar with matched, softly
 * damped squash-and-stretch springs on `scaleX` and `scaleY` (no tilt).
 *
 * Tuned for a single cohesive jelly swell that settles cleanly in ~420–520ms
 * without prolonged subpixel ClearType shimmer on Windows.
 */
export const PROMPT_POP_IN_SPRING = {
  fadeMs: 90,
  durationMs: 520,
  translateY: { from: 42, stiffness: 300, damping: 22, mass: 1 },
  scaleX: { from: 0.88, stiffness: 320, damping: 19, mass: 1 },
  scaleY: { from: 0.78, stiffness: 280, damping: 17.5, mass: 1 },
} as const;

interface SpringSpec {
  from: number;
  stiffness: number;
  damping: number;
  mass: number;
}

interface WebAnimationHandle {
  onfinish: (() => void) | null;
  cancel(): void;
}

interface AnimatableElement {
  animate(keyframes: Record<string, string | number>[], options: Record<string, unknown>): WebAnimationHandle;
}

function sampleSpring(to: number, spec: SpringSpec, tSeconds: number): number {
  const { from, stiffness, damping, mass } = spec;
  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const delta = to - from;
  if (zeta >= 1) {
    const exp = Math.exp(-omega0 * tSeconds);
    return to - delta * exp * (1 + omega0 * tSeconds);
  }
  const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
  const exp = Math.exp(-zeta * omega0 * tSeconds);
  return to - delta * exp * (Math.cos(omegaD * tSeconds) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(omegaD * tSeconds));
}

export function buildPromptPopInKeyframes(
  durationMs: number = PROMPT_POP_IN_SPRING.durationMs,
  steps = 36,
): Record<string, string | number>[] {
  const frames: Record<string, string | number>[] = [];
  for (let i = 0; i <= steps; i++) {
    const progress = i / steps;
    const tMs = progress * durationMs;
    const tSec = tMs / 1000;
    const fadeProgress = Math.min(1, tMs / PROMPT_POP_IN_SPRING.fadeMs);
    const opacity = i === steps ? 1 : 1 - (1 - fadeProgress) * (1 - fadeProgress);
    const y = i === steps ? 0 : sampleSpring(0, PROMPT_POP_IN_SPRING.translateY, tSec);
    const sx = i === steps ? 1 : sampleSpring(1, PROMPT_POP_IN_SPRING.scaleX, tSec);
    const sy = i === steps ? 1 : sampleSpring(1, PROMPT_POP_IN_SPRING.scaleY, tSec);
    frames.push({
      offset: progress,
      opacity: Number(opacity.toFixed(4)),
      transform: `translate3d(0, ${y.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
    });
  }
  return frames;
}

function resolveAnimatableElement(node: unknown): AnimatableElement | null {
  if (!node || typeof node !== "object") return null;
  const candidate = node as { animate?: unknown; getNode?: () => unknown };
  if (typeof candidate.animate === "function") return candidate as AnimatableElement;
  if (typeof candidate.getNode === "function") {
    const inner = candidate.getNode();
    if (
      inner &&
      typeof inner === "object" &&
      typeof (inner as { animate?: unknown }).animate === "function"
    ) {
      return inner as AnimatableElement;
    }
  }
  return null;
}

function prefersReducedMotion(): boolean {
  if (Platform.OS !== "web") return false;
  const g = globalThis as typeof globalThis & {
    matchMedia?: (query: string) => { matches?: boolean };
  };
  try {
    return Boolean(g.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

export interface PromptPopInBinding {
  style: Record<string, unknown>;
  ref: (node: unknown) => void;
}

/**
 * Returns an `Animated` style and ref that pop a newly sent prompt bubble out
 * of the composer on mount. On web, drives the exact spring curve via the Web
 * Animations API on the compositor thread so React streaming/layout cannot
 * jitter the entrance, and drops `willChange`/transform after settling so
 * ClearType text renders crisply. Inactive or reduced-motion renders return
 * `undefined` so historical messages pay zero animation overhead.
 */
export function usePromptPopIn(
  active: boolean,
  origin: "bottom-right" | "bottom" = "bottom-right",
): PromptPopInBinding | undefined {
  const shouldAnimate = useRef(active && !prefersReducedMotion()).current;
  const [settled, setSettled] = useState(false);
  const nodeRef = useRef<unknown>(null);
  const setRef = useCallback((node: unknown) => {
    nodeRef.current = node;
  }, []);
  const opacity = useRef(new Animated.Value(shouldAnimate ? 0 : 1)).current;
  const translateY = useRef(
    new Animated.Value(shouldAnimate ? PROMPT_POP_IN_SPRING.translateY.from : 0),
  ).current;
  const scaleX = useRef(
    new Animated.Value(shouldAnimate ? PROMPT_POP_IN_SPRING.scaleX.from : 1),
  ).current;
  const scaleY = useRef(
    new Animated.Value(shouldAnimate ? PROMPT_POP_IN_SPRING.scaleY.from : 1),
  ).current;

  useEffect(() => {
    if (!shouldAnimate) return;
    let cancelled = false;
    const markSettled = () => {
      if (!cancelled) setSettled(true);
    };

    if (Platform.OS === "web") {
      const el = resolveAnimatableElement(nodeRef.current);
      if (el) {
        // Hand control to the compositor; WAAPI overrides inline values from
        // frame 0 and `fill: "none"` returns to crisp rest styles on finish.
        opacity.setValue(1);
        translateY.setValue(0);
        scaleX.setValue(1);
        scaleY.setValue(1);
        const anim = el.animate(buildPromptPopInKeyframes(), {
          duration: PROMPT_POP_IN_SPRING.durationMs,
          easing: "linear",
          fill: "none",
        });
        anim.onfinish = markSettled;
        return () => {
          cancelled = true;
          anim.onfinish = null;
          anim.cancel();
        };
      }
    }

    const animation = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: PROMPT_POP_IN_SPRING.fadeMs,
        easing: Easing.out(Easing.quad),
        useNativeDriver,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        stiffness: PROMPT_POP_IN_SPRING.translateY.stiffness,
        damping: PROMPT_POP_IN_SPRING.translateY.damping,
        mass: PROMPT_POP_IN_SPRING.translateY.mass,
        restSpeedThreshold: 0.5,
        restDisplacementThreshold: 0.25,
        useNativeDriver,
      }),
      Animated.spring(scaleX, {
        toValue: 1,
        stiffness: PROMPT_POP_IN_SPRING.scaleX.stiffness,
        damping: PROMPT_POP_IN_SPRING.scaleX.damping,
        mass: PROMPT_POP_IN_SPRING.scaleX.mass,
        restSpeedThreshold: 0.002,
        restDisplacementThreshold: 0.002,
        useNativeDriver,
      }),
      Animated.spring(scaleY, {
        toValue: 1,
        stiffness: PROMPT_POP_IN_SPRING.scaleY.stiffness,
        damping: PROMPT_POP_IN_SPRING.scaleY.damping,
        mass: PROMPT_POP_IN_SPRING.scaleY.mass,
        restSpeedThreshold: 0.002,
        restDisplacementThreshold: 0.002,
        useNativeDriver,
      }),
    ]);
    animation.start(({ finished }) => {
      if (finished) markSettled();
    });
    return () => {
      cancelled = true;
      animation.stop();
    };
  }, [shouldAnimate, opacity, translateY, scaleX, scaleY]);

  if (!shouldAnimate) return undefined;
  if (settled) {
    // Keep the Animated.View mounted (no remount/selection loss), but drop
    // transform & willChange so resting text and backdrop blur stay crisp.
    return { style: {}, ref: setRef };
  }
  return {
    ref: setRef,
    style: {
      opacity,
      transformOrigin: origin === "bottom" ? "50% 100%" : "100% 100%",
      transform: [{ translateY }, { scaleX }, { scaleY }],
      ...(Platform.OS === "web"
        ? { willChange: "transform, opacity", backfaceVisibility: "hidden" }
        : null),
    },
  };
}
