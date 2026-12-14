/** The Testing sub-issue: one section per repo. */
export const testing = {
  frame: `## Testing

The pull requests to validate in this release. Tick each one once it has been tested.
`,
  repo: `### {{name}}

{{#note}}
_{{.}}_

{{/note}}
{{#prs}}
- [ ] <!-- mishka:item {{id}} {{fingerprint}} --> [#{{number}}]({{url}}) {{title}} (by {{author}})
{{/prs}}
{{^prs}}
No pull requests to test.
{{/prs}}
{{#more}}

_{{.}}_
{{/more}}
`,
};
