/**
 * Copyright 2026 Arm Limited
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// generated with AI
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

test('a standalone application mounts, resizes, interacts with and disposes two independent package instances', async ({ page }) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'analyzer-embedding-'));
    const errors: string[] = [];
    const traffic: { url: string; token?: string; signals: string[]; viewports: number; graphs: number; closed: boolean }[] = [];
    let example: { url: string; close(): Promise<void> } | undefined;
    try {
        // Run from a separate application tree containing only the generic runtime,
        // the installed UI package and the example. No extension or SDS adapter exists here.
        await fs.cp(path.join(__dirname, 'dist'), directory, { recursive: true });
        const { startExample } = require(path.join(directory, 'server.cjs'));
        example = await startExample();
        if (!example) { throw new Error('Example did not start'); }
        await page.addInitScript(() => {
            for (const name of ['acquireVsCodeApi', 'require', 'process']) {
                Object.defineProperty(window, name, { get() { throw new Error('Forbidden host API accessed: ' + name); } });
            }
        });
        page.on('pageerror', error => errors.push(error.message));
        page.on('websocket', socket => {
            const connection: (typeof traffic)[number] = { url: socket.url(), signals: [], viewports: 0, graphs: 0, closed: false };
            traffic.push(connection);
            socket.on('close', () => { connection.closed = true; });
            socket.on('framesent', ({ payload }) => {
                if (typeof payload !== 'string') { return; }
                const frame = JSON.parse(payload);
                if (frame.type === 'register') { connection.token = frame.token; }
                if (frame.type === 'viewport') { connection.viewports++; }
            });
            socket.on('framereceived', ({ payload }) => {
                if (typeof payload === 'string') {
                    const frame = JSON.parse(payload);
                    if (frame.type === 'registered') { connection.signals = frame.catalogue.signals.map((signal: { id: string }) => signal.id); }
                } else if (payload.length >= 48 && payload.readUInt8(10) === 1) { connection.graphs++; }
            });
        });
        await page.goto(example.url);
        await expect.poll(() => traffic.length).toBe(2);
        await expect.poll(() => traffic.map(connection => connection.signals)).toEqual([['temperature'], ['pressure']]);
        expect(traffic[0].token).not.toBe(traffic[1].token);
        await expect.poll(() => traffic.every(connection => connection.graphs > 0)).toBe(true);
        // A second tab must register its own pair without replacing either original session.
        const tab = await page.context().newPage();
        const tabTokens: string[] = [];
        tab.on('websocket', socket => socket.on('framesent', ({ payload }) => {
            if (typeof payload !== 'string') { return; }
            const frame = JSON.parse(payload);
            if (frame.type === 'register') { tabTokens.push(frame.token); }
        }));
        await tab.goto(example.url);
        await expect(tab.locator('#second .viewer').getByText('Pressure', { exact: true }).first()).toBeVisible();
        await expect.poll(() => tabTokens.length).toBe(2);
        expect(new Set([...tabTokens, ...traffic.map(connection => connection.token)]).size).toBe(4);
        await tab.getByRole('button', { name: 'Close temperature view' }).click();
        await expect(tab.locator('#first')).toHaveAttribute('data-closed', 'true');
        await tab.close();
        expect(traffic.some(connection => connection.closed)).toBe(false);
        const counts = traffic.map(connection => connection.viewports);
        await page.setViewportSize({ width: 1320, height: 950 });
        await expect.poll(() => traffic.every((connection, i) => connection.viewports > counts[i])).toBe(true);
        const first = page.locator('#first .viewer');
        const second = page.locator('#second .viewer');
        await expect(first.getByText('Temperature', { exact: true }).first()).toBeVisible();
        await expect(first.getByText('Pressure', { exact: true })).toHaveCount(0);
        await expect(second.getByText('Pressure', { exact: true }).first()).toBeVisible();
        const beforeInteraction = traffic[0].viewports;
        await first.hover({ position: { x: 500, y: 140 } });
        await page.mouse.wheel(0, -400);
        await expect.poll(() => traffic[0].viewports).toBeGreaterThan(beforeInteraction);
        await page.getByRole('button', { name: 'Close temperature view', exact: true }).click();
        await expect(page.locator('#first')).toHaveAttribute('data-closed', 'true');
        await expect.poll(() => traffic[0].closed).toBe(true);
        expect(traffic[1].closed).toBe(false);
        const replay = new WebSocket(traffic[0].url);
        try {
            await once(replay, 'open');
            const closed = once(replay, 'close');
            replay.send(JSON.stringify({ type: 'register', version: '1.0', token: traffic[0].token }));
            expect((await closed)[0]).toMatchObject({ code: 1008 });
        } finally { replay.close(); }
        const beforeSecond = traffic[1].viewports;
        await second.hover({ position: { x: 500, y: 140 } });
        await page.mouse.wheel(0, -400);
        await expect.poll(() => traffic[1].viewports).toBeGreaterThan(beforeSecond);
        await page.getByRole('button', { name: 'Close pressure view', exact: true }).click();
        await expect(page.locator('#second')).toHaveAttribute('data-closed', 'true');
        await expect.poll(() => traffic.every(connection => connection.closed)).toBe(true);
        expect(errors).toEqual([]);
        await page.goto('about:blank');
        await example.close();
        await expect(fetch(example.url)).rejects.toThrow();
    } finally {
        await page.goto('about:blank').catch(() => {});
        await example?.close();
        // This path comes exclusively from the temporary application mkdtemp above.
        await fs.rm(directory, { recursive: true, force: true });
    }
});
