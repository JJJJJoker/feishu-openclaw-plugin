/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * Round control for bot-to-bot conversations.
 *
 * Manages conversation rounds to prevent infinite loops between
 * collaborating bots. Uses thread-scoped keys for isolation in
 * topic groups.
 */
import { threadScopedKey } from "../channel/chat-queue.js";
// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
/**
 * State for a single conversation scope.
 */
// ---------------------------------------------------------------------------
// RoundControl class
// ---------------------------------------------------------------------------
/**
 * Manages conversation rounds for bot-to-bot collaboration.
 *
 * Round state is scoped by account+chat+thread to ensure isolation
 * between different conversations.
 */
export class RoundControl {
    defaultMaxRounds;
    defaultTtlMs;
    states = new Map();
    sweepInterval = null;
    constructor(options = {}) {
        this.defaultMaxRounds = options.defaultMaxRounds ?? 10;
        this.defaultTtlMs = options.defaultTtlMs ?? 1800000; // 30 minutes
        // Start periodic cleanup
        this.sweepInterval = setInterval(() => {
            this.sweep();
        }, 60000); // Every minute
        // Allow the process to exit even if this timer is active
        this.sweepInterval.unref();
    }
    /**
     * Build a scope key for the given parameters.
     */
    buildScopeKey(accountId, chatId, threadId) {
        return threadScopedKey(`${accountId}:${chatId}`, threadId);
    }
    /**
     * Get the current state for a scope.
     *
     * @param scopeKey - The scope key (from buildScopeKey)
     * @returns The current state or default state if not found
     */
    getState(scopeKey) {
        const state = this.states.get(scopeKey);
        if (!state) {
            return {
                rounds: 0,
                triggerUserId: undefined,
                lastActivityAt: Date.now(),
            };
        }
        return state;
    }
    /**
     * Increment the round counter for a scope.
     *
     * @param scopeKey - The scope key
     * @returns The new round count
     */
    increment(scopeKey) {
        const state = this.getState(scopeKey);
        const newState = {
            ...state,
            rounds: state.rounds + 1,
            lastActivityAt: Date.now(),
        };
        this.states.set(scopeKey, newState);
        return newState.rounds;
    }
    /**
     * Reset the round counter for a scope.
     * Called when a new user message is received.
     *
     * @param scopeKey - The scope key
     */
    reset(scopeKey) {
        this.states.delete(scopeKey);
    }
    /**
     * Set the trigger user for a scope.
     * This is the human user who initiated the conversation.
     *
     * @param scopeKey - The scope key
     * @param triggerUserId - The user ID who triggered the conversation
     */
    setTriggerUser(scopeKey, triggerUserId) {
        const state = this.getState(scopeKey);
        this.states.set(scopeKey, {
            ...state,
            triggerUserId,
            lastActivityAt: Date.now(),
        });
    }
    /**
     * Get the trigger user for a scope.
     *
     * @param scopeKey - The scope key
     * @returns The trigger user ID or undefined
     */
    getTriggerUser(scopeKey) {
        return this.getState(scopeKey).triggerUserId;
    }
    /**
     * Check if the round limit has been reached.
     *
     * @param scopeKey - The scope key
     * @param maxRounds - Maximum rounds (uses default if not specified)
     * @returns Object with reached flag and current count
     */
    checkRoundLimit(scopeKey, maxRounds) {
        const limit = maxRounds ?? this.defaultMaxRounds;
        const state = this.getState(scopeKey);
        return {
            reached: state.rounds >= limit,
            current: state.rounds,
            limit,
            remaining: Math.max(0, limit - state.rounds),
        };
    }
    /**
     * Check if this is the last round before the limit.
     *
     * @param scopeKey - The scope key
     * @param maxRounds - Maximum rounds
     * @returns True if this is the last round
     */
    isLastRound(scopeKey, maxRounds) {
        const limit = maxRounds ?? this.defaultMaxRounds;
        const state = this.getState(scopeKey);
        return state.rounds === limit - 1;
    }
    /**
     * Remove expired entries.
     */
    sweep() {
        const now = Date.now();
        for (const [key, state] of this.states.entries()) {
            if (now - state.lastActivityAt > this.defaultTtlMs) {
                this.states.delete(key);
            }
        }
    }
    /**
     * Dispose of the round control instance.
     */
    dispose() {
        if (this.sweepInterval) {
            clearInterval(this.sweepInterval);
            this.sweepInterval = null;
        }
        this.states.clear();
    }
}
// ---------------------------------------------------------------------------
// Module-level singleton
// ---------------------------------------------------------------------------
let roundControlInstance = null;
/**
 * Get the singleton RoundControl instance.
 */
export function getRoundControl() {
    if (!roundControlInstance) {
        roundControlInstance = new RoundControl();
    }
    return roundControlInstance;
}
/**
 * Dispose of the singleton RoundControl instance.
 */
export function disposeRoundControl() {
    if (roundControlInstance) {
        roundControlInstance.dispose();
        roundControlInstance = null;
    }
}
//# sourceMappingURL=round-control.js.map
