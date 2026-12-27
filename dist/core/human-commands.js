export const HUMAN_COMMANDS = [
    'board recover',
    'plugins accept', 'plugins revoke', 'plugins recover',
    'approve', 'reject', 'rework', 'waive', 'drop', 'tests unlock', 'track set',
    'config apply', 'config dismiss',
    'backlog move', 'backlog drop', 'license set',
    // How an epic is going is a person's assessment; an agent records it under a mandate (B383).
    'backlog epic status',
    // Granting or revoking a mandate for an agent is a person's decision (B382).
    'mandate grant', 'mandate revoke', 'roles migrate', 'takeover', 'release-control',
    // Removing the harness switches the guard off: a person's decision (B41).
    'uninstall',
    // What a role of the agent team says is a person's decision (B72).
    'team accept',
    // An answer to an open question is a person's decision (B62).
    'answer',
    // CI configuration (often a protected path) and the ci-green gate are a person's decision (B94).
    'ci init',
    // Issuing an executor's token is a person's decision (B118): the token is an identity, not a config value.
    'task executors token',
    'task executors accept',
    // An A2A agent's question may ask for a decision the plan did not make: a person answers it (E30 B359).
    'task answer',
];
