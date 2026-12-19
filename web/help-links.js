const repository = "https://github.com/zhangtuo723/drama-canvas";
const issues = repository + "/issues/new?template=";

export const helpLinks = {
  guide: "https://zhangtuo723.github.io/drama-canvas/#short-drama",
  changes: repository + "/blob/main/CHANGELOG.md",
  star: repository,
  bug: issues + "bug_report.yml",
  feature: issues + "feature_request.yml",
  discovery: issues + "discovery.yml",
};

export function telegramGroup(value) {
  return typeof value === "string" &&
    /^https:\/\/t\.me\/(?:[a-zA-Z][a-zA-Z0-9_]{4,31}|(?:\+|joinchat\/)[a-zA-Z0-9_-]+)$/.test(
      value,
    )
    ? value
    : null;
}
