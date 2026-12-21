export function jiraPageMarker(doc: Document): boolean {
  return doc.querySelector('body#jira, #jira-header, #jira-navigation, meta[name="ajs-jira-base-url"], meta[name="ajs-issue-key"]') !== null;
}
