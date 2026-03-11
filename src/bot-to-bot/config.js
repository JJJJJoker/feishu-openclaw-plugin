/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * Bot-to-Bot configuration schema and utilities.
 *
 * Defines the Zod schemas for B2B collaboration and provides helper
 * functions to resolve and query collaborator configurations.
 */
import { z } from "zod";
// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------
/**
 * Role enum for collaborators.
 * - coordinator: The lead bot that orchestrates the conversation
 * - member: A specialist bot that responds to specific tasks
 */
const B2BRoleEnum = z.enum(["coordinator", "member"]);
export const BotToBotCollaboratorSchema = z.object({
    /** Unique alias for the collaborator (e.g., "analyst", "writer") */
    alias: z.string().min(1),
    /** Account ID of the collaborator bot */
    accountId: z.string().min(1),
    /** Role of this collaborator */
    role: B2BRoleEnum,
    /** Optional description of this collaborator's capabilities */
    description: z.string().optional(),
});
export const BotToBotSchema = z.object({
    /** Enable bot-to-bot collaboration */
    enabled: z.boolean().optional().default(false),
    /** Maximum number of conversation rounds (prevents infinite loops) */
    maxRounds: z.number().int().min(1).max(100).optional().default(10),
    /** List of collaborator configurations */
    collaborators: z.array(BotToBotCollaboratorSchema).min(1),
    /** Time-to-live for round state entries in milliseconds (default: 30 minutes) */
    roundTtlMs: z.number().int().min(60000).optional().default(1800000),
});
// ---------------------------------------------------------------------------
// Utility Functions
// ---------------------------------------------------------------------------
/**
 * Resolve and validate the bot-to-bot configuration from a Feishu config.
 *
 * @param feishuCfg - The Feishu account configuration
 * @returns The validated B2B config or undefined if not configured
 */
export function resolveBotToBotConfig(feishuCfg) {
    if (!feishuCfg?.botToBot) {
        return undefined;
    }
    try {
        return BotToBotSchema.parse(feishuCfg.botToBot);
    }
    catch {
        return undefined;
    }
}
/**
 * Find a collaborator by its alias.
 *
 * @param config - The B2B configuration
 * @param alias - The alias to search for (with or without # prefix)
 * @returns The collaborator or undefined if not found
 */
export function findCollaboratorByAlias(config, alias) {
    const normalizedAlias = alias.startsWith("#") ? alias.slice(1) : alias;
    return config.collaborators.find((c) => c.alias.toLowerCase() === normalizedAlias.toLowerCase());
}
/**
 * Find a collaborator by its account ID.
 *
 * @param config - The B2B configuration
 * @param accountId - The account ID to search for
 * @returns The collaborator or undefined if not found
 */
export function findCollaboratorByAccountId(config, accountId) {
    return config.collaborators.find((c) => c.accountId === accountId);
}
/**
 * Find the coordinator in the collaboration.
 *
 * @param config - The B2B configuration
 * @returns The coordinator collaborator or undefined if not found
 */
export function findCoordinator(config) {
    return config.collaborators.find((c) => c.role === "coordinator");
}
/**
 * Check if an account is a participant in the B2B collaboration.
 *
 * @param config - The B2B configuration
 * @param accountId - The account ID to check
 * @returns True if the account is a participant
 */
export function isB2BParticipant(config, accountId) {
    return config.collaborators.some((c) => c.accountId === accountId);
}
/**
 * Get the list of collaborators that a given account is allowed to mention.
 *
 * - Coordinators can mention all members
 * - Members can only mention the coordinator
 *
 * @param config - The B2B configuration
 * @param accountId - The account ID making the mention
 * @returns Array of collaborators that can be mentioned
 */
export function getAllowedMentionTargets(config, accountId) {
    const currentCollaborator = findCollaboratorByAccountId(config, accountId);
    if (!currentCollaborator) {
        return [];
    }
    if (currentCollaborator.role === "coordinator") {
        // Coordinator can mention all members
        return config.collaborators.filter((c) => c.role === "member");
    }
    else {
        // Member can only mention the coordinator
        const coordinator = findCoordinator(config);
        return coordinator ? [coordinator] : [];
    }
}
/**
 * Get the role of a participant by account ID.
 *
 * @param config - The B2B configuration
 * @param accountId - The account ID
 * @returns The role or undefined if not a participant
 */
export function getParticipantRole(config, accountId) {
    const collaborator = findCollaboratorByAccountId(config, accountId);
    return collaborator?.role;
}
/**
 * Check if B2B is enabled and properly configured.
 *
 * @param feishuCfg - The Feishu account configuration
 * @returns True if B2B is enabled and has valid configuration
 */
export function isB2BEnabled(feishuCfg) {
    const config = resolveBotToBotConfig(feishuCfg);
    return config?.enabled === true && config.collaborators.length > 0;
}
//# sourceMappingURL=config.js.map
