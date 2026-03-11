/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * Local event bus for bot-to-bot communication.
 *
 * Provides a simple in-process pub/sub mechanism for broadcasting
 * messages between bot accounts within the same process. This bypasses
 * the limitation that Feishu's im.message.receive_v1 event does not
 * deliver bot-sent messages.
 */
// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// B2BEventBus class
// ---------------------------------------------------------------------------
/**
 * Local event bus for bot-to-bot message delivery.
 *
 * Uses a simple subscriber pattern where each account monitor
 * subscribes to receive messages targeting that account.
 */
export class B2BEventBus {
    subscribers = new Map();
    /**
     * Subscribe to receive B2B events for a specific account.
     *
     * @param accountId - The account ID to subscribe for
     * @param handler - The handler function for events
     * @returns Unsubscribe function
     */
    subscribe(accountId, handler) {
        const handlers = this.subscribers.get(accountId) ?? new Set();
        handlers.add(handler);
        this.subscribers.set(accountId, handlers);
        // Return unsubscribe function
        return () => {
            const handlers = this.subscribers.get(accountId);
            if (handlers) {
                handlers.delete(handler);
                if (handlers.size === 0) {
                    this.subscribers.delete(accountId);
                }
            }
        };
    }
    /**
     * Unsubscribe a handler from an account.
     *
     * @param accountId - The account ID
     * @param handler - The handler to unsubscribe
     */
    unsubscribe(accountId, handler) {
        const handlers = this.subscribers.get(accountId);
        if (handlers) {
            handlers.delete(handler);
            if (handlers.size === 0) {
                this.subscribers.delete(accountId);
            }
        }
    }
    /**
     * Broadcast a B2B event to the target account(s).
     *
     * Errors in handlers are caught and logged to prevent one
     * failing handler from affecting others.
     *
     * @param event - The event to broadcast
     */
    broadcast(event) {
        const targetAccountIds = Array.isArray(event.targetAccountId)
            ? event.targetAccountId
            : [event.targetAccountId];
        for (const accountId of targetAccountIds) {
            const handlers = this.subscribers.get(accountId);
            if (!handlers)
                continue;
            for (const handler of handlers) {
                try {
                    handler(event);
                }
                catch (err) {
                    console.error(`[B2BEventBus] Handler error for account ${accountId}:`, err);
                }
            }
        }
    }
    /**
     * Get the number of subscribers for an account.
     *
     * @param accountId - The account ID
     * @returns Number of subscribers
     */
    getSubscriberCount(accountId) {
        return this.subscribers.get(accountId)?.size ?? 0;
    }
    /**
     * Check if there are any subscribers for an account.
     *
     * @param accountId - The account ID
     * @returns True if there are subscribers
     */
    hasSubscribers(accountId) {
        const handlers = this.subscribers.get(accountId);
        return handlers !== undefined && handlers.size > 0;
    }
    /**
     * Get all account IDs that have subscribers.
     *
     * @returns Array of account IDs with subscribers
     */
    getSubscribedAccountIds() {
        return Array.from(this.subscribers.keys());
    }
    /**
     * Dispose of the event bus.
     */
    dispose() {
        this.subscribers.clear();
    }
}
// ---------------------------------------------------------------------------
// Module-level singleton
// ---------------------------------------------------------------------------
let eventBusInstance = null;
/**
 * Get the singleton B2BEventBus instance.
 */
export function getB2BEventBus() {
    if (!eventBusInstance) {
        eventBusInstance = new B2BEventBus();
    }
    return eventBusInstance;
}
/**
 * Dispose of the singleton B2BEventBus instance.
 */
export function disposeB2BEventBus() {
    if (eventBusInstance) {
        eventBusInstance.dispose();
        eventBusInstance = null;
    }
}
//# sourceMappingURL=event-bus.js.map
