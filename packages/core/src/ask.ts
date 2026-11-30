/**
 * "Ask Nexura" on a ticket: "#nexura …", "/nexura …", "@Nexura …" typed as text, or a note starting "Nexura, …".
 * (Jira does not offer app users in @-mention or assignee pickers.)
 */
const ASK = /(?:^|\s)[@#/]nexura\b|^\s*nexura\s*[,:?]/i;
export const asksNexura = (text: string): boolean => ASK.test(text ?? '');
