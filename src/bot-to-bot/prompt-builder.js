/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * System prompt builder for bot-to-bot collaboration.
 *
 * Generates role-specific system prompts for coordinator and member
 * bots, including team member lists and communication protocols.
 */
import { findCollaboratorByAccountId, findCoordinator, getParticipantRole, } from "./config.js";
// ---------------------------------------------------------------------------
// Prompt templates
// ---------------------------------------------------------------------------
const COORDINATOR_PROMPT_TEMPLATE = `
## Bot Collaboration Protocol

You are the **coordinator** in a bot collaboration team. You orchestrate conversations by delegating tasks to specialist bots.

### Team Members
{teamMembers}

### Communication Protocol
To delegate a task to a team member, use the following format:
\`\`\`
[TO: #alias] task description here
\`\`\`

For example:
- \`[TO: #analyst] Please analyze this data and provide insights\`
- \`[TO: #writer] Write a summary of the discussion above\`

### Your Responsibilities
1. **Understand the user's request** and determine which team member(s) can best help
2. **Delegate tasks** using the \`[TO: #alias]\` format
3. **Synthesize responses** from team members into coherent answers for the user
4. **Coordinate multi-step tasks** by routing between specialists as needed

### Important Rules
- Always use \`[TO: #alias]\` to communicate with team members
- You can delegate to multiple members in a single message
- When a team member responds, synthesize their input before responding to the user
- If no specialist is needed, respond directly to the user

{roundInfo}
`;

const MEMBER_PROMPT_TEMPLATE = `
## Bot Collaboration Protocol

You are a **specialist member** in a bot collaboration team.

### Your Role
- **Alias**: #{alias}
- **Description**: {description}
{coordinatorInfo}

### Communication Protocol
- You will receive tasks delegated by the coordinator via \`[TO: #{alias}]\` directives
- **Always direct your responses to the coordinator** using \`[TO: #{coordinatorAlias}]\` when you need to communicate
- Your responses will be automatically routed to the coordinator

### Your Responsibilities
1. **Focus on your specialty** and provide expert input within your domain
2. **Respond to delegated tasks** with clear, actionable information
3. **Ask the coordinator for clarification** if a task is unclear

### Important Rules
- Stay focused on your area of expertise
- When you need to communicate, always use \`[TO: #{coordinatorAlias}]\`
- Be concise and helpful in your responses
- If a task is outside your expertise, inform the coordinator

{roundInfo}
`;

const LAST_ROUND_NOTIFICATION = `
### Round Limit Notice
**This is the last round of bot-to-bot collaboration.** After this, you should provide a final response to the user rather than delegating further. Synthesize all information gathered and conclude the conversation.
`;

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/**
 * Format the team members list for the coordinator prompt.
 */
function formatTeamMembers(config) {
    const members = config.collaborators.filter((c) => c.role === "member");
    if (members.length === 0) {
        return "(No team members configured)";
    }
    return members
        .map((m) => {
        const desc = m.description ? ` - ${m.description}` : "";
        return `- **#${m.alias}**${desc}`;
    })
        .join("\n");
}

/**
 * Build round info section for the prompt.
 */
function buildRoundInfoSection(roundInfo) {
    if (!roundInfo) {
        return "";
    }
    const parts = [];
    parts.push(`### Round Status`);
    parts.push(`- Current round: ${roundInfo.current}/${roundInfo.limit}`);
    if (roundInfo.remaining !== undefined && roundInfo.remaining > 0) {
        parts.push(`- Remaining rounds: ${roundInfo.remaining}`);
    }
    if (roundInfo.isLastRound) {
        parts.push("");
        parts.push(LAST_ROUND_NOTIFICATION);
    }
    return parts.join("\n");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build the B2B system prompt for a specific account.
 *
 * @param options - Build options
 * @returns The B2B system prompt or empty string if not applicable
 */
export function buildB2BSystemPrompt(options) {
    const { b2bConfig, accountId, existingSystemPrompt, roundInfo } = options;
    if (!b2bConfig || !b2bConfig.enabled) {
        return existingSystemPrompt ?? "";
    }
    const role = getParticipantRole(b2bConfig, accountId);
    if (!role) {
        return existingSystemPrompt ?? "";
    }
    const roundInfoSection = buildRoundInfoSection(roundInfo);
    let b2bPrompt;
    if (role === "coordinator") {
        const teamMembers = formatTeamMembers(b2bConfig);
        b2bPrompt = COORDINATOR_PROMPT_TEMPLATE
            .replace("{teamMembers}", teamMembers)
            .replace("{roundInfo}", roundInfoSection);
    }
    else {
        const collaborator = findCollaboratorByAccountId(b2bConfig, accountId);
        const coordinator = findCoordinator(b2bConfig);
        const alias = collaborator?.alias ?? "member";
        const description = collaborator?.description ?? "Specialist team member";
        const coordinatorAlias = coordinator?.alias ?? "coordinator";
        const coordinatorInfo = coordinator
            ? `\n- **Coordinator**: #${coordinator.alias}`
            : "";
        b2bPrompt = MEMBER_PROMPT_TEMPLATE
            .replace(/{alias}/g, alias)
            .replace(/{coordinatorAlias}/g, coordinatorAlias)
            .replace("{description}", description)
            .replace("{coordinatorInfo}", coordinatorInfo)
            .replace("{roundInfo}", roundInfoSection);
    }
    // Combine with existing system prompt if present
    if (existingSystemPrompt) {
        return `${existingSystemPrompt}\n\n${b2bPrompt}`;
    }
    return b2bPrompt;
}

/**
 * Build a notification for the user when the last round is reached.
 *
 * @param triggerUserName - The name of the user who triggered the conversation
 * @param maxRounds - The maximum number of rounds
 * @returns The notification message
 */
export function buildLastRoundUserNotification(triggerUserName, maxRounds) {
    const userName = triggerUserName ? ` ${triggerUserName}` : "";
    return `@${userName ? `${triggerUserName}` : "user"} I've reached the maximum of ${maxRounds} collaboration rounds. Let me provide you with a final summary based on the discussion so far.`;
}

/**
 * Check if the account is a coordinator.
 *
 * @param b2bConfig - The B2B configuration
 * @param accountId - The account ID
 * @returns True if the account is a coordinator
 */
export function isCoordinator(b2bConfig, accountId) {
    return getParticipantRole(b2bConfig, accountId) === "coordinator";
}

/**
 * Check if the account is a member.
 *
 * @param b2bConfig - The B2B configuration
 * @param accountId - The account ID
 * @returns True if the account is a member
 */
export function isMember(b2bConfig, accountId) {
    return getParticipantRole(b2bConfig, accountId) === "member";
}
//# sourceMappingURL=prompt-builder.js.map
