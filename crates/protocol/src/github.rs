//! A project's GitHub repository, as the GitHub view shows it (`Request::GitHub`).
//! The daemon asks GitHub through the user's `gh` command, signed in already.

use serde::{Deserialize, Serialize};

/// A page of the GitHub view.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubPage {
    Pulls,
    Issues,
    Roadmap,
    Actions,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhRepo {
    /// `owner/name`.
    pub name: String,
    pub url: String,
    /// `PUBLIC`, `PRIVATE` or `INTERNAL`.
    pub visibility: String,
    pub default_branch: Option<String>,
    /// Who `gh` is signed in as.
    pub viewer: String,
}

/// One page's content.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "page", rename_all = "snake_case")]
pub enum GhPageData {
    Pulls {
        pulls: Vec<GhPull>,
        /// Open pull requests, when there are more than listed.
        total: u32,
    },
    Issues {
        issues: Vec<GhIssue>,
        total: u32,
    },
    Roadmap {
        milestones: Vec<GhMilestone>,
        /// The repository's open GitHub projects, most recently updated first.
        projects: Vec<GhProject>,
        /// Why projects could not be read (`gh` lacks the `read:project` scope…).
        projects_error: Option<String>,
    },
    Actions {
        runs: Vec<GhRun>,
        releases: Vec<GhRelease>,
        /// Commits on the local default branch since the latest release's tag.
        unreleased: Option<GhUnreleased>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GhChecks {
    Passing,
    Failing,
    Pending,
    /// No checks ran.
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GhReview {
    Approved,
    ChangesRequested,
    Required,
    /// No review rule and no review yet.
    None,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhPull {
    pub number: u32,
    pub title: String,
    pub url: String,
    pub author: String,
    pub draft: bool,
    /// Its branch, and the one it goes into.
    pub branch: String,
    pub base: String,
    pub updated_at: String,
    pub additions: u32,
    pub deletions: u32,
    pub changed_files: u32,
    pub comments: u32,
    pub checks: GhChecks,
    /// Checks that failed (or errored, timed out…).
    pub failed_checks: Vec<GhCheck>,
    pub pending_checks: u32,
    pub passed_checks: u32,
    pub review: GhReview,
    /// The signed-in user is asked to review it.
    pub review_requested: bool,
    /// Who reviewed, with their latest verdict (`APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`).
    pub reviews: Vec<GhReviewer>,
    /// Review comments not marked resolved, the first comment of each thread.
    pub open_threads: Vec<GhThread>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhCheck {
    pub name: String,
    /// `FAILURE`, `TIMED_OUT`, `ERROR`…
    pub conclusion: String,
    pub url: Option<String>,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhReviewer {
    pub login: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhThread {
    pub path: String,
    pub line: Option<u32>,
    pub author: String,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhIssue {
    pub number: u32,
    pub title: String,
    pub url: String,
    pub body: String,
    pub author: String,
    pub created_at: String,
    pub updated_at: String,
    pub comments: u32,
    pub labels: Vec<GhLabel>,
    pub milestone: Option<String>,
    /// The milestone's due date and number, to put issues in the project's order.
    #[serde(default)]
    pub milestone_due_on: Option<String>,
    #[serde(default)]
    pub milestone_number: Option<u32>,
    pub assignees: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhLabel {
    pub name: String,
    /// Hex, without `#`.
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhMilestone {
    pub title: String,
    pub url: String,
    pub due_on: Option<String>,
    pub open: u32,
    pub closed: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhProject {
    pub title: String,
    pub url: String,
    /// By its Status field's options, in their order; items without a status last.
    pub columns: Vec<GhColumn>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhColumn {
    pub name: String,
    /// GitHub's color name (`GREEN`, `YELLOW`…), if any.
    pub color: Option<String>,
    pub items: Vec<GhItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhItem {
    /// `issue`, `pull` or `draft`.
    pub kind: String,
    pub number: Option<u32>,
    pub title: String,
    pub url: Option<String>,
    /// `OPEN`, `CLOSED`, `MERGED`.
    pub state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhRun {
    pub id: u64,
    pub workflow: String,
    pub title: String,
    /// The branch or tag it ran on.
    pub branch: Option<String>,
    pub event: String,
    /// `queued`, `in_progress`, `completed`…
    pub status: String,
    /// When completed: `success`, `failure`, `cancelled`, `skipped`…
    pub conclusion: Option<String>,
    pub url: String,
    pub started_at: String,
    pub duration_secs: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhRelease {
    pub name: String,
    pub tag: String,
    pub url: String,
    pub latest: bool,
    pub draft: bool,
    pub prerelease: bool,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhUnreleased {
    /// The tag compared with.
    pub tag: String,
    pub branch: String,
    /// Newest first, at most 30.
    pub commits: Vec<GhCommit>,
    /// More commits than listed.
    pub more: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GhCommit {
    pub hash: String,
    pub subject: String,
    /// Not on the remote's branch yet.
    pub unpushed: bool,
}
