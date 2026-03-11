/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * Parser for bot-to-bot mention directives.
 *
 * Parses the `[TO: #alias]` syntax used for routing messages between
 * collaborating bots in a group chat.
 */
// ---------------------------------------------------------------------------
// Regex patterns
// ---------------------------------------------------------------------------
/**
 * Pattern to match mention blocks.
 * Format: [TO: #alias1 #alias2 ...] content
 *
 * - Captures one or more aliases (each prefixed with #)
 * - Supports Chinese characters in aliases (\u4e00-\u9fff)
 * - Captures content until the next [TO: block or end of string
 */
const MENTION_BLOCK_REGEX = /\[TO:\s*((?:#[\w\u4e00-\u9fff]+\s*)+)\]\s*([\s\S]*?)(?=\[TO:|$)/gi;
/**
 * Lightweight pattern to check for presence of any mention directive.
 * Used as a fast pre-check before full parsing.
 */
const HAS_MENTION_DIRECTIVE_REGEX = /\[TO:\s*#[\w\u4e00-\u9fff]/i;
/**
 * Pattern to extract individual aliases from a mention block.
 */
const ALIAS_PATTERN = /#([\w\u4e00-\u9fff]+)/g;
// ---------------------------------------------------------------------------
// Parser functions
// ---------------------------------------------------------------------------
/**
 * Check if the text contains any mention directives.
 * This is a lightweight pre-check before full parsing.
 *
 * @param text - The text to check
 * @returns True if the text contains mention directives
 */
export function hasMentionDirectives(text) {
    if (!text || typeof text !== "string") {
        return false;
    }
    return HAS_MENTION_DIRECTIVE_REGEX.test(text);
}
/**
 * Parse mention blocks from text.
 *
 * Each mention block has the format:
 *   [TO: #alias1 #alias2 ...] content for those aliases
 *
 * Multiple blocks can exist in the same message:
 *   [TO: #analyst] Analyze this data
 *   [TO: #writer] Write a summary
 *
 * @param text - The text to parse
 * @returns Parsed mention blocks and any remaining text
 */
export function parseMentionBlocks(text) {
    if (!text || typeof text !== "string") {
        return { mentions: [], remainingText: "" };
    }
    const mentions = [];
    let remainingText = "";
    let lastIndex = 0;
    let match;
    // Reset regex state
    MENTION_BLOCK_REGEX.lastIndex = 0;
    while ((match = MENTION_BLOCK_REGEX.exec(text)) !== null) {
        const aliasBlock = match[1];
        const content = match[2]?.trim() ?? "";
        // Extract individual aliases
        const aliases = [];
        let aliasMatch;
        ALIAS_PATTERN.lastIndex = 0;
        while ((aliasMatch = ALIAS_PATTERN.exec(aliasBlock)) !== null) {
            aliases.push(aliasMatch[1]);
        }
        if (aliases.length > 0) {
            mentions.push({
                aliases,
                content,
            });
        }
        lastIndex = MENTION_BLOCK_REGEX.lastIndex;
    }
    // Collect any text after the last mention block
    if (lastIndex < text.length) {
        remainingText = text.slice(lastIndex).trim();
    }
    // Also collect any text before the first mention block
    const firstMatch = MENTION_BLOCK_REGEX.exec(text);
    if (firstMatch && firstMatch.index > 0) {
        const prefixText = text.slice(0, firstMatch.index).trim();
        if (prefixText) {
            remainingText = remainingText
                ? `${prefixText}\n\n${remainingText}`
                : prefixText;
        }
    }
    // Reset regex state again
    MENTION_BLOCK_REGEX.lastIndex = 0;
    return { mentions, remainingText };
}
/**
 * Extract all unique aliases mentioned in the text.
 *
 * @param text - The text to parse
 * @returns Array of unique aliases (without # prefix)
 */
export function extractMentionedAliases(text) {
    if (!text || typeof text !== "string") {
        return [];
    }
    const { mentions } = parseMentionBlocks(text);
    const aliasSet = new Set();
    for (const mention of mentions) {
        for (const alias of mention.aliases) {
            aliasSet.add(alias);
        }
    }
    return Array.from(aliasSet);
}
/**
 * Strip all mention directives from text, leaving only the content.
 *
 * @param text - The text to strip
 * @returns Text with mention directives removed
 */
export function stripMentionDirectives(text) {
    if (!text || typeof text !== "string") {
        return "";
    }
    const { mentions, remainingText } = parseMentionBlocks(text);
    const parts = [];
    for (const mention of mentions) {
        if (mention.content) {
            parts.push(mention.content);
        }
    }
    if (remainingText) {
        parts.push(remainingText);
    }
    return parts.join("\n\n").trim();
}
/**
 * Build a mention directive string for one or more aliases.
 *
 * @param aliases - Array of aliases (with or without # prefix)
 * @param content - The content to include
 * @returns Formatted mention directive
 */
export function buildMentionDirective(aliases, content) {
    const normalizedAliases = aliases.map((a) => a.startsWith("#") ? a : `#${a}`);
    const aliasStr = normalizedAliases.join(" ");
    return `[TO: ${aliasStr}] ${content}`;
}
//# sourceMappingURL=mention-parser.js.map
