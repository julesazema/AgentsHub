//! The GitHub view end to end: a daemon, a repository whose remote is on GitHub,
//! and a stand-in for `gh` that answers as GitHub would.

use pastre_protocol::{
    client::Client, GhAction, GhChecks, GhMergeMethod, GhPageData, GhVerdict, GitHubPage, Reply, Request,
};
use std::{
    os::unix::fs::PermissionsExt,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

const PULLS: &str = r#"{"data":{"viewer":{"login":"me"},"repository":{"nameWithOwner":"acme/app","url":"https://github.com/acme/app","visibility":"PUBLIC","defaultBranchRef":{"name":"main"},
"pullRequests":{"totalCount":1,"nodes":[{"number":7,"title":"Fix it","url":"https://github.com/acme/app/pull/7","isDraft":false,"headRefName":"fix","baseRefName":"main","updatedAt":"2026-12-17T10:00:00Z","additions":1,"deletions":2,"changedFiles":1,"author":{"login":"me"},"reviewDecision":null,"comments":{"totalCount":0},"reviewRequests":{"nodes":[]},"latestReviews":{"nodes":[]},"reviewThreads":{"nodes":[]},
"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE","contexts":{"nodes":[{"__typename":"CheckRun","name":"test","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://x","title":null}]}}}}]}}]}}}}"#;

const RELEASES: &str = r#"{"data":{"viewer":{"login":"me"},"repository":{"nameWithOwner":"acme/app","url":"https://github.com/acme/app","visibility":"PUBLIC","defaultBranchRef":{"name":"main"},
"releases":{"nodes":[{"name":"","tagName":"v1.0.0","url":"https://github.com/acme/app/releases/tag/v1.0.0","isLatest":true,"isDraft":false,"isPrerelease":false,"publishedAt":"2026-12-01T00:00:00Z","description":"- First"}]}}}}"#;

const RUNS: &str = r#"{"total_count":1,"workflow_runs":[{"id":9,"name":"CI","display_title":"Fix it","head_branch":"fix","event":"push","status":"completed","conclusion":"success","html_url":"https://github.com/acme/app/actions/runs/9","created_at":"2026-12-17T10:00:00Z","run_started_at":"2026-12-17T10:00:00Z","updated_at":"2026-12-17T10:02:05Z","pull_requests":[{"number":1,"base":{"repo":{"url":"https://api.github.com/repos/fork/app"}}},{"number":7,"base":{"repo":{"url":"https://api.github.com/repos/acme/app"}}}]}]}"#;

const JOBS: &str = r#"{"total_count":2,"jobs":[{"id":31,"name":"test","status":"completed","conclusion":"failure","html_url":"https://x/31","started_at":"2026-12-17T10:00:00Z","completed_at":"2026-12-17T10:01:00Z","steps":[{"name":"Set up job","status":"completed","conclusion":"success"},{"name":"Run npm test","status":"completed","conclusion":"failure"}]},{"id":32,"name":"deploy","status":"queued","conclusion":null,"html_url":"https://x/32","started_at":"2026-12-17T10:00:00Z","completed_at":null,"steps":[]}]}"#;

const INBOX: &str = r#"[{"updated_at":"2026-12-17T10:00:00Z","subject":{"type":"PullRequest","url":"https://api.github.com/repos/acme/app/pulls/7"}}]"#;

const FILES: &str = r#"[{"sha":"1","filename":"src/b.rs","previous_filename":"src/a.rs","status":"renamed","additions":1,"deletions":1,"changes":2,"patch":"@@ -1,2 +1,2 @@\n one\n-two\n+three"},{"sha":"2","filename":"logo.png","status":"added","additions":0,"deletions":0,"changes":0}]"#;

fn git(dir: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"])
        .args(args)
        .status()
        .unwrap()
        .success();
    assert!(ok, "git {args:?}");
}

#[tokio::test]
async fn reads_a_github_repository_through_gh() {
    let dir = tempfile::tempdir().unwrap();
    // The stand-in gh: answers by what is asked.
    let answers = dir.path().join("answers");
    std::fs::create_dir(&answers).unwrap();
    std::fs::write(answers.join("pulls"), PULLS).unwrap();
    std::fs::write(answers.join("releases"), RELEASES).unwrap();
    std::fs::write(answers.join("runs"), RUNS).unwrap();
    std::fs::write(answers.join("inbox"), INBOX).unwrap();
    std::fs::write(answers.join("files"), FILES).unwrap();
    std::fs::write(answers.join("jobs"), JOBS).unwrap();
    let gh = dir.path().join("gh");
    std::fs::write(
        &gh,
        format!(
            "#!/bin/sh\nd={}\nprintf '%s|' \"$@\" > $d/asked\ncase \"$*\" in\n*pullRequests*) cat $d/pulls ;;\n*releases*) cat $d/releases ;;\n*notifications*) cat $d/inbox ;;\n*pulls/7/files*page=1) cat $d/files ;;\n'api -X POST repos/acme/app/actions/runs/9/rerun-failed-jobs') echo '{{}}' ;;\n*issues/7/comments*|*pulls/7/reviews*|*ReviewThread*) echo '{{\"data\":{{}}}}' ;;\n*pulls/7/merge*sha=good*) echo '{{}}' ;;\n*pulls/7/merge*) echo 'gh: Head branch was modified. Review and try the merge again. (HTTP 409)' >&2; exit 1 ;;\n*POST*) echo 'This workflow is already running' >&2; exit 1 ;;\n*runs/9/jobs*) cat $d/jobs ;;\n*jobs/31/logs) echo '2026-12-17T10:00:59.0000000Z ##[error]boom' ;;\n*jobs/32/logs) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;\n*actions/runs*) cat $d/runs ;;\n*) echo 'unknown' >&2; exit 1 ;;\nesac\n",
            answers.display()
        ),
    )
    .unwrap();
    std::fs::set_permissions(&gh, std::fs::Permissions::from_mode(0o755)).unwrap();
    // Only this test runs in this binary: setting the variable is safe.
    unsafe { std::env::set_var("PASTRE_GH", &gh) };

    // A repository on GitHub, released at v1.0.0, then one commit.
    let repo = dir.path().join("app");
    std::fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-q", "-b", "main"]);
    git(&repo, &["remote", "add", "origin", "git@github.com:acme/app.git"]);
    git(&repo, &["commit", "-q", "--allow-empty", "-m", "first"]);
    git(&repo, &["tag", "v1.0.0"]);
    git(&repo, &["commit", "-q", "--allow-empty", "-m", "after the release"]);

    let cfg = pastred::Config::in_dir(&dir.path().join("state"), "/nonexistent/pastre".into());
    let socket = cfg.socket.clone();
    let (stop, stopped) = oneshot::channel::<()>();
    let task = tokio::spawn(pastred::run(cfg, async {
        let _ = stopped.await;
    }));
    let deadline = Instant::now() + Duration::from_secs(5);
    while !socket.exists() {
        assert!(Instant::now() < deadline, "daemon did not start");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let (client, _events) = Client::connect(&socket, "test").await.unwrap();

    let reply = client.request(Request::GitHub { path: repo.clone(), page: GitHubPage::Pulls }).await.unwrap();
    let Reply::GitHub { repo: gh_repo, data: GhPageData::Pulls { pulls, total } } = reply else { panic!("{reply:?}") };
    assert_eq!((gh_repo.name.as_str(), gh_repo.viewer.as_str(), total), ("acme/app", "me", 1));
    assert_eq!((pulls[0].number, pulls[0].checks), (7, GhChecks::Failing));
    assert_eq!(pulls[0].unread_since.as_deref(), Some("2026-12-17T10:00:00Z"));

    let reply = client.request(Request::GitHub { path: repo.clone(), page: GitHubPage::Actions }).await.unwrap();
    let Reply::GitHub { data: GhPageData::Actions { runs, releases, unreleased }, .. } = reply else { panic!("{reply:?}") };
    assert_eq!((runs[0].duration_secs, releases[0].name.as_str()), (Some(125), "v1.0.0"));
    assert_eq!((runs[0].pull, releases[0].notes.as_str()), (Some(7), "- First"));
    let unreleased = unreleased.unwrap();
    let subjects: Vec<_> = unreleased.commits.iter().map(|c| (c.subject.as_str(), c.unpushed)).collect();
    // No upstream: nothing counted as unpushed.
    assert_eq!(subjects, [("after the release", false)]);

    // What a pull request changes; a picture comes without its changes.
    let reply = client.request(Request::GitHubDiff { path: repo.clone(), number: 7 }).await.unwrap();
    let Reply::GitHubDiff { files, more } = reply else { panic!("{reply:?}") };
    assert!(!more);
    assert_eq!((files[0].path.as_str(), files[0].from.as_deref()), ("src/b.rs", Some("src/a.rs")));
    assert!(files[0].patch.as_deref().unwrap().ends_with("-two\n+three"));
    assert_eq!((files[1].status.as_str(), &files[1].patch), ("added", &None));

    // A run's jobs, the step that failed, and what its log says.
    let reply = client.request(Request::GitHubRun { path: repo.clone(), run_id: 9 }).await.unwrap();
    let Reply::GitHubRun { jobs } = reply else { panic!("{reply:?}") };
    let said: Vec<_> = jobs.iter().map(|j| (j.id, j.check.state.as_str(), j.check.title.as_deref(), j.check.started_at.is_some())).collect();
    assert_eq!(said, [(31, "failed", Some("Run npm test"), true), (32, "pending", None, false)]);
    for (job_id, said) in [(31, "boom"), (32, "")] {
        let reply = client.request(Request::GitHubJobLog { path: repo.clone(), job_id }).await.unwrap();
        assert!(matches!(&reply, Reply::GitHubJobLog { log } if log == said), "{reply:?}");
    }

    // A run's failed jobs, again; one GitHub will not run says why.
    let reply = client.request(Request::GitHubRerun { path: repo.clone(), run_id: 9 }).await.unwrap();
    assert!(matches!(reply, Reply::Ok), "{reply:?}");
    let reply = client.request(Request::GitHubRerun { path: repo.clone(), run_id: 10 }).await;
    assert!(format!("{reply:?}").contains("already running"), "{reply:?}");

    // Comments, answers, reviews: the text goes as it is, whatever it looks like.
    let act = |action| client.request(Request::GitHubAct { path: repo.clone(), number: 7, action });
    let asked = || std::fs::read_to_string(answers.join("asked")).unwrap();
    assert!(matches!(act(GhAction::Comment { body: "@file\n\"42\"".into() }).await.unwrap(), Reply::Ok));
    assert_eq!(asked(), "api|-X|POST|repos/acme/app/issues/7/comments|-f|body=@file\n\"42\"|");
    assert!(matches!(act(GhAction::Reply { thread: "T1".into(), body: "42".into() }).await.unwrap(), Reply::Ok));
    assert!(asked().contains("addPullRequestReviewThreadReply") && asked().ends_with("|-f|thread=T1|-f|body=42|"), "{}", asked());
    assert!(matches!(act(GhAction::Resolve { thread: "T1".into(), resolved: false }).await.unwrap(), Reply::Ok));
    assert!(asked().contains(" unresolveReviewThread("), "{}", asked());
    let approve = GhAction::Review { verdict: GhVerdict::Approve, body: String::new() };
    assert!(matches!(act(approve).await.unwrap(), Reply::Ok));
    assert_eq!(asked(), "api|-X|POST|repos/acme/app/pulls/7/reviews|-f|event=APPROVE|-f|body=|");
    // Nothing is sent without a text where one is needed.
    let refused = act(GhAction::Review { verdict: GhVerdict::RequestChanges, body: " \n".into() }).await;
    assert!(format!("{refused:?}").contains("write something"), "{refused:?}");
    assert!(asked().contains("event=APPROVE"));

    // Merged as it was read: a branch that moved since is refused.
    let merge = |head: &str| GhAction::Merge { method: GhMergeMethod::Squash, head: head.into() };
    assert!(matches!(act(merge("good")).await.unwrap(), Reply::Ok));
    assert_eq!(asked(), "api|-X|PUT|repos/acme/app/pulls/7/merge|-f|sha=good|-f|merge_method=squash|");
    let moved = act(merge("old")).await;
    assert!(format!("{moved:?}").contains("Head branch was modified"), "{moved:?}");
    let unread = act(merge("")).await;
    assert!(format!("{unread:?}").contains("read again"), "{unread:?}");

    // gh failing: its message comes through.
    let reply = client.request(Request::GitHub { path: repo.clone(), page: GitHubPage::Issues }).await;
    assert!(format!("{reply:?}").contains("unknown"), "{reply:?}");

    // Not on GitHub.
    let elsewhere = dir.path().join("elsewhere");
    std::fs::create_dir(&elsewhere).unwrap();
    git(&elsewhere, &["init", "-q"]);
    let reply = client.request(Request::GitHub { path: elsewhere, page: GitHubPage::Pulls }).await;
    assert!(format!("{reply:?}").contains("not on GitHub"), "{reply:?}");

    stop.send(()).unwrap();
    task.await.unwrap().unwrap();
}
