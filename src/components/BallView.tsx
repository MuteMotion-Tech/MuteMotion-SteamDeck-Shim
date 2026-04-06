import React, { VFC, useEffect, useRef } from "react";
import { call } from "@decky/api";

// =============================================================================
// BallView — Canvas 2D + Critically Damped Spring Physics (Single Dot Mode)
// =============================================================================
// Render loop driven by setInterval (NOT requestAnimationFrame) to survive
// Gamescope CEF render-pause during game launch.
// =============================================================================

const OMEGA = 20.0;           // spring constant
const TRAIL_LENGTH = 10;      // length of ghost tail
const DOT_RADIUS = 15;        // single dot is larger than grid dots
const GAIN_X = 16.0;
const GAIN_Y = 24.0;
const MAX_TRAVEL_X = 400.0;   // much larger bounds for single ball
const MAX_TRAVEL_Y = 250.0;
const RENDER_INTERVAL = 16;   // ~60fps via setInterval

/** Analytical critically damped spring — exact ODE solution */
function updateSpring(
    pos: number, vel: number, target: number, dt: number
): { pos: number; vel: number } {
    if (dt > 0.1) dt = 0.1;
    const x0 = pos - target;
    const v0 = vel;
    const exp = Math.exp(-OMEGA * dt);
    const term = (v0 + OMEGA * x0) * dt;
    return {
        pos: target + (x0 + term) * exp,
        vel: (v0 - OMEGA * term) * exp,
    };
}

export const BallView: VFC = () => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const lastTimeRef = useRef<number>(0);
    const targetRef = useRef({ x: 0, y: 0 });
    const opacityRef = useRef(0.8);

    // simple spring state for the single dot alongside frame history buffer
    const stateRef = useRef({
        posX: 0, posY: 0, velX: 0, velY: 0,
        trail: [] as {x: number, y: number}[]
    });

    // poll IMU data — decoupled from render loop
    useEffect(() => {
        let mounted = true;
        const poll = async () => {
            if (!mounted) return;
            try {
                const r: any = await call("get_visual_offset", {});
                if (r && r.offset !== undefined && r.offset !== -88.8) {
                    const inv = r.invert_axis === false ? 1.0 : -1.0;
                    const rx = (r.offset_x || 0) * GAIN_X * inv;
                    const ry = (r.offset_y || 0) * GAIN_Y * inv;
                    targetRef.current.x = Math.max(-MAX_TRAVEL_X, Math.min(MAX_TRAVEL_X, rx));
                    targetRef.current.y = Math.max(-MAX_TRAVEL_Y, Math.min(MAX_TRAVEL_Y, ry));
                    if (r.opacity !== undefined) opacityRef.current = r.opacity;
                }
            } catch (_) {}
        };
        const iv = setInterval(poll, 16);
        poll();
        return () => { mounted = false; clearInterval(iv); };
    }, []);

    // render loop — setInterval driven to survive gamescope render pause
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext("2d");
        lastTimeRef.current = 0;

        // set initial position to center
        const cw0 = canvas.clientWidth || 1280;
        const ch0 = canvas.clientHeight || 800;
        stateRef.current.posX = cw0 / 2;
        stateRef.current.posY = ch0 / 2;

        const renderFrame = () => {
            if (!ctx) return;
            const now = performance.now();

            const cw = canvas.clientWidth || 1280;
            const ch = canvas.clientHeight || 800;

            if (canvas.width !== cw || canvas.height !== ch) {
                canvas.width = cw;
                canvas.height = ch;
                stateRef.current.posX = cw / 2;
                stateRef.current.posY = ch / 2;
            }

            if (lastTimeRef.current === 0) lastTimeRef.current = now;
            let dt = (now - lastTimeRef.current) / 1000;
            lastTimeRef.current = now;
            if (dt <= 0 || dt > 0.5) dt = 1 / 60;

            const w = canvas.width;
            const h = canvas.height;
            const target = targetRef.current;
            const baseAlpha = opacityRef.current;

            ctx.clearRect(0, 0, w, h);

            const centerX = w / 2;
            const centerY = h / 2;

            // global target pos
            const tx = centerX + target.x;
            const ty = centerY + target.y;

            const s = stateRef.current;
            const rx = updateSpring(s.posX, s.velX, tx, dt);
            const ry = updateSpring(s.posY, s.velY, ty, dt);
            s.posX = rx.pos; s.velX = rx.vel;
            s.posY = ry.pos; s.velY = ry.vel;

            // buffer current frame coords into history sequence for ghosts
            s.trail.push({ x: s.posX, y: s.posY });
            if (s.trail.length > TRAIL_LENGTH) s.trail.shift();

            // draw chronological trace back into history buffer
            for (let t = 0; t < s.trail.length; t++) {
                const hist = s.trail[t];
                const trailAlpha = baseAlpha * ((t + 1) / s.trail.length) * 0.4;
                const trailRadius = DOT_RADIUS * ((t + 1) / s.trail.length);
                ctx.beginPath();
                ctx.arc(hist.x, hist.y, trailRadius, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(0, 255, 204, ${trailAlpha})`;
                ctx.fill();
            }

            // Draw glowing main ball
            ctx.beginPath();
            ctx.arc(s.posX, s.posY, DOT_RADIUS, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(0, 255, 204, ${baseAlpha})`;
            ctx.shadowColor = `rgba(0, 255, 204, ${baseAlpha * 0.5})`;
            ctx.shadowBlur = 15;
            ctx.fill();

            // reset shadow for next frame to prevent accumulation bugs
            ctx.shadowBlur = 0;
        };

        const iv = setInterval(renderFrame, RENDER_INTERVAL);
        return () => clearInterval(iv);
    }, []);

    return (
        <canvas
            ref={canvasRef}
            style={{
                position: "fixed",
                top: 0, 
                left: 0,
                width: "100vw", 
                height: "100vh",
                pointerEvents: "none",
                zIndex: 9999,
            }}
        />
    );
};
