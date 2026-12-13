import {http, HttpHandler} from 'msw'
import {
  HTTP_AUTHORIZATION_REQUIRED,
  HTTP_BAD_REQUEST,
  HTTP_CREATED,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_NO_CONTENT,
  HTTP_OK,
} from '../net/http'
import {MOCK_BRANCHES} from '../net/github/Branches.fixture'
import {MOCK_COMMENTS, MOCK_COMMENTS_POST_DELETION} from '../net/github/Comments.fixture'
import {MOCK_COMMITS, MOCK_SAVED_COMMIT_SHA} from '../net/github/Commits.fixture'
import {MOCK_FILES} from '../net/github/Files.fixture'
import {createMockIssues, sampleIssues, testModelsIssues} from '../net/github/Issues.fixture'
import {MOCK_ORGANIZATIONS} from '../net/github/Organizations.fixture'
import {MOCK_REPOSITORY, MOCK_USER_REPOSITORIES} from '../net/github/Repositories.fixture'
import {WIDE_COMMENT_BODY, WIDE_NOTE, WIDE_NOTE_COOKIE} from '../tests/fixtures/wideNote'
import {ADVANCED_HEAD_COOKIE, VERSION_HISTORY_PATH, versionCommits, versionContents} from '../tests/fixtures/versionHistory'
import {fixtureBlobSha} from './fixtureBlobSha'


interface Defines {
  GITHUB_BASE_URL: string
  GITHUB_BASE_URL_UNAUTHENTICATED: string
}

let commentDeleted = false

const WIDE_COMMENT_ID = 1144935999

/** @return Whether the page set the cookie that adds tests/fixtures/wideNote.ts's issue */
function isWideNoteOn(): boolean {
  return typeof document !== 'undefined' && document.cookie.split('; ').includes(`${WIDE_NOTE_COOKIE}=1`)
}

// Comments posted since the page loaded, by issue number. The comments GET
// answers with them after the fixture's, and the issues GET counts them, the
// way GitHub would: a post re-reads the thread
// (NoteCardCreate#createNewComment → fetchComments) and a GET without the new
// comment would take it back off the screen. Module
// state, like `commentDeleted`: in a browser it lives as long as the page, so
// every spec starts from the fixture alone.
const postedComments: Record<string, object[]> = {}
let nextPostedCommentId = 1
const POSTED_COMMENT_ID_BASE = 2000000000

// The owner whose every read GitHub refuses as rate-limited, the way it
// answers a signed-out caller past its hourly budget: 403 with
// `x-ratelimit-remaining: 0` and the reset as epoch seconds
// (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).
// The body is GitHub's, but with a documentation-range IP where GitHub puts
// the caller's.
export const RATE_LIMITED_OWNER = 'ratelimitedowner'
const RATE_LIMIT_RESET_IN_S = 900
const MS_PER_S = 1000


/**
 * Static stubs GitHub orgs, repos, issues.
 *
 * @param defines Configuration defines
 * @param authed Whether authenticated
 * @return handlers
 */
export default function githubApiHandlers(defines: Defines, authed: boolean): HttpHandler[] {
  const GH_BASE_AUTHED = defines.GITHUB_BASE_URL
  const GH_BASE_UNAUTHED = defines.GITHUB_BASE_URL_UNAUTHENTICATED
  return [
    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/${RATE_LIMITED_OWNER}/*`, () => {
      const reset = Math.floor(Date.now() / MS_PER_S) + RATE_LIMIT_RESET_IN_S
      return Response.json({
        message: 'API rate limit exceeded for 203.0.113.7. (But here\'s the good news: Authenticated requests ' +
          'get a higher rate limit. Check out the documentation for more details.)',
        documentation_url: 'https://docs.github.com/rest/overview/resources-in-the-rest-api#rate-limiting',
      }, {
        status: HTTP_FORBIDDEN,
        headers: {
          'x-ratelimit-limit': '60',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-used': '60',
          'x-ratelimit-reset': String(reset),
          'x-ratelimit-resource': 'core',
        },
      })
    }),

    http.get<{org: string, repo: string}>(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/issues`, ({params}) => {
      const {org, repo} = params
      const baseIssues = org === 'bldrs-ai' && repo === 'test-models' ? testModelsIssues : sampleIssues
      // The wide-markdown issue is last, so every other issue keeps its number.
      const createdIssues = createMockIssues(org, repo,
        isWideNoteOn() && baseIssues === sampleIssues ? [...baseIssues, WIDE_NOTE] : baseIssues)
      // An issue counts the comments posted to it, as GitHub's would: the
      // list is read again when a thread closes (useNotesSync), and a stale
      // count would take the post back off the row.
      const counted = org === 'pablo-mayrgundter' && repo === 'Share' ?
        (createdIssues as {number: number, comments: number}[]).map((issue) => ({
          ...issue,
          comments: issue.comments + (postedComments[String(issue.number)] || []).length,
        })) :
        createdIssues
      return new Response(
        JSON.stringify(counted),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    http.get<{org: string, repo: string, issueNumber: string}>(
      `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/issues/:issueNumber/comments`,
      ({params}) => {
        const {org, repo, issueNumber} = params

        if (org === 'bldrs-ai' && repo === 'test-models' && issueNumber) {
          // test-models' one note (testModelsIssues) has no comments. An
          // answer, not a 404: a failed read isn't kept, so a 404 here would
          // be asked again on every selection (net/github/keptReads.js).
          return Response.json([])
        }

        if (org !== 'pablo-mayrgundter' || repo !== 'Share' || !issueNumber) {
          return new Response(null, {status: HTTP_NOT_FOUND})
        }

        const posted = postedComments[issueNumber] || []
        const wide = isWideNoteOn() ? [{...MOCK_COMMENTS.data[0], id: WIDE_COMMENT_ID, body: WIDE_COMMENT_BODY}] : []
        if (commentDeleted) {
          commentDeleted = false
          return new Response(
            JSON.stringify([...MOCK_COMMENTS_POST_DELETION.data, ...posted]),
            {
              status: HTTP_OK,
              headers: {'Content-Type': 'application/json'},
            },
          )
        }
        return new Response(
          JSON.stringify([...MOCK_COMMENTS.data, ...wide, ...posted]),
          {
            status: HTTP_OK,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }),

    http.get<{org: string, repo: string, path: string}>(
      `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/contents/:path`,
      ({params, request}) => {
        const {org, repo, path} = params
        const ref = new URL(request.url).searchParams.get('ref')

        if (decodeURIComponent(path).endsWith('lfs-model.usdz')) {
          // Git LFS: the Contents API serves the pointer inline (it is
          // ~130 bytes, far under the 1MB threshold) and download_url
          // points at raw.githubusercontent.com, which serves the same
          // pointer. Only media.githubusercontent.com has the object.
          const pointer =
            'version https://git-lfs.github.com/spec/v1\n' +
            'oid sha256:364dde066e1c7a8e4d24060a3dc66e4bf98d9263d1a4b2c9f0e1a2b3c4d5e6f7\n' +
            'size 24911208\n'
          const pointerSize = 133
          return new Response(
            JSON.stringify({
              name: 'lfs-model.usdz',
              path: decodeURIComponent(path),
              sha: 'lfs00000000000000000000000000000000000000',
              size: pointerSize,
              download_url: `https://raw.githubusercontent.com/${org}/${repo}/${ref}/${decodeURIComponent(path)}`,
              type: 'file',
              content: btoa(pointer),
              encoding: 'base64',
            }),
            {
              status: HTTP_OK,
              headers: {'Content-Type': 'application/json'},
            },
          )
        }

        if (org === 'cypresstester' && repo === 'test-repo' && ref === MOCK_SAVED_COMMIT_SHA) {
          // A missing download URL target makes both Save E2Es depend on
          // the source bytes already in OPFS. The in-app surface saves box.ifc;
          // the Versions cases save public/index.ifc.
          const blobSha = path === 'saved-in-app.ifc' ?
            'b5789ca662cea7106a6d33971aa9a8ecb459f836' :
            'bb68dd1c80942a2ad67362840bd20516edd40316'
          return Response.json({
            sha: blobSha,
            download_url: '/__test_fixtures__/saved-source-must-be-cached.ifc',
            type: 'file',
          })
        }

        if ((org === 'cypresstester') ||
           (org === 'Swiss-Property-AG' &&
            repo === 'Momentum-Public' &&
            path === 'Momentum.ifc' &&
            (ref === 'main' ||
             ref === 'testsha1testsha1testsha1testsha1testsha1' ||
             ref === 'testsha2testsha2testsha2testsha2testsha2' ||
             ref === 'testsha3testsha3testsha3testsha3testsha3'))) {
          // Every cypresstester file downloads index.ifc from this origin.
          // window.ifc used to point at raw.githubusercontent.com for a spec's
          // page.route to serve, and in a 2026-11 run that route was never
          // what answered: the load got bytes with no ISO-10303-21 header
          // and failed, the opens of window.ifc in the GitHub specs being
          // skipped meanwhile for flaking (#1269). open-205's surface E2E
          // (#2021) opens it from the GitHub file browser.
          const downloadUrl = org === 'cypresstester' ? '/index.ifc' :
            `https://raw.githubusercontent.com/${org}/${repo}/${ref}/${path}`

          return new Response(
            JSON.stringify({
              name: 'test-model.ifc',
              path: 'cypresstester/test-repo/test-model.ifc',
              sha: '1fc13089c8851fd9c5d39cda54788823a8606564',
              size: 36206,
              url: 'https://api.github.com/repos/cypresstester/test-repo/contents/test-model.ifc?ref=main',
              html_url: 'https://github.com/cypresstester/test-repo/contents/test-model.ifc',
              git_url: 'https://api.github.com/repos/cypresstester/test-repo/git/blobs/1fc13089c8851fd9c5d39cda54788823a8606564',
              download_url: downloadUrl,
              type: 'file',
              content: 'dGVzdCBkYXRh\n',
              encoding: 'base64',
              _links: {
                self: 'https://api.github.com/repos/cypresstester/test-repo/contents/test-model.ifc?ref=main',
                git: 'https://api.github.com/repos/cypresstester/test-repo/git/blobs/1fc13089c8851fd9c5d39cda54788823a8606564',
                html: 'https://github.com/cypresstester/test-repo/contents/test-model.ifc',
              },
            }),
            {
              status: HTTP_OK,
              headers: {'Content-Type': 'application/json'},
            },
          )
        }

        if (org === 'bldrs-ai' && repo === 'test-models' && decodeURIComponent(path) === VERSION_HISTORY_PATH) {
          const contents = versionContents(ref, isAdvancedVersionHead())
          return contents ? Response.json(contents) : Response.json({message: 'Not Found'}, {status: HTTP_NOT_FOUND})
        }

        if (org === 'bldrs-ai' && repo === 'test-models') {
          // E2e fixtures live under src/tests/fixtures/github/, copied
          // into docs/__test_fixtures__/ by `bun run test-flows-build` and
          // served by the playwright dev server. Returning a localhost
          // download_url here keeps the whole flow on one host with no
          // service-worker / page.route ordering games.
          const decodedPath = decodeURIComponent(path)
          return new Response(
            JSON.stringify({
              name: decodedPath.split('/').pop(),
              path: decodedPath,
              sha: fixtureBlobSha(decodedPath),
              size: 0,
              url: `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/${org}/${repo}/contents/${decodedPath}?ref=${ref}`,
              html_url: `https://github.com/${org}/${repo}/blob/${ref}/${decodedPath}`,
              git_url: `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}` +
                `/repos/${org}/${repo}/git/blobs/${fixtureBlobSha(decodedPath)}`,
              download_url: `/__test_fixtures__/${org}/${repo}/${ref}/${decodedPath}`,
              type: 'file',
            }),
            {
              status: HTTP_OK,
              headers: {'Content-Type': 'application/json'},
            },
          )
        }

        if (org !== 'bldrs-ai' || repo !== 'Share' || path !== 'README.md') {
          return new Response(
            JSON.stringify({
              message: 'Not Found',
              documentation_url: 'https://docs.github.com/http/reference/repos#get-repository-content',
            }),
            {
              status: HTTP_NOT_FOUND,
              headers: {'Content-Type': 'application/json'},
            },
          )
        }

        let downloadURL = 'https://raw.githubusercontent.com/bldrs-ai/Share/main/README.md'

        if (ref === 'main') {
          downloadURL += '?token=MAINBRANCHCONTENT'
        } else if (ref === 'a-new-branch') {
          downloadURL += '?token=TESTTOKENFORNEWBRANCH'
        }

        return new Response(
          JSON.stringify({
            name: 'README.md',
            path: 'README.md',
            sha: 'a5dd511780350dfbf2374196d8f069114a7d9205',
            size: 1359,
            url: `${GH_BASE_UNAUTHED}/repos/bldrs-ai/Share/contents/README.md?ref=main`,
            html_url: 'https://github.com/bldrs-ai/Share/blob/main/README.md',
            git_url: `${GH_BASE_UNAUTHED}/repos/bldrs-ai/Share/git/blobs/a5dd511780350dfbf2374196d8f069114a7d9205`,
            download_url: downloadURL,
            type: 'file',
            content: 'U2hhcmUgaXMgYSB3ZWItYmFzZWQgQklNICYgQ0FEIGludGVncmF0aW9uIGVu\n' +
              'dmlyb25tZW50IGZyb20gW2JsZHJzLmFpXShodHRwczovL2JsZHJzLmFpLyku\n' +
              'CgotICpPcGVuKiBhbnkgSUZDIG1vZGVsIG9uIGdpdGh1YiBieSBwYXN0aW5n\n' +
              'IGludG8gdGhlIHNlYXJjaGJhciwgb3IgdXBsb2FkaW5nIGZyb20geW91ciBs\n' +
              'b2NhbCBkZXNrdG9wLgotICpWaWV3KiB0aGUgbW9kZWwsICpuYXZpZ2F0ZSog\n' +
              'aXRzIHN0cnVjdHVyZSBhbmQgdXNlICpjdXQgcGxhbmVzKiB0byB2aWV3IGlu\n' +
              'c2lkZS4KLSAqU2VhcmNoKiB0aGUgbW9kZWwncyBlbGVtZW50cyBhbmQgcHJv\n' +
              'cGVydGllcy4KLSAqQ29sbGFib3JhdGUqIHdpdGggdGVhbW1hdGVzIGJ5IGNv\n' +
              'bW1lbnRpbmcgb24gbW9kZWwgcGFydHMgYW5kIHByb3BlcnRpZXMgKGluIGRl\n' +
              'dmVsb3BtZW50KS4KLSAqU2hhcmUqIHdpdGggdGVhbW1hdGVzLCB1c2luZyBw\n' +
              'ZXJtYWxpbmtzIHRvIG1vZGVsIHBhcnRzIHdpdGggZXhhY3QgY2FtZXJhIHZp\n' +
              'ZXdzLgotICpFeHRlbmQqIG91ciBwbGF0Zm9ybSB3aXRoIHlvdXIgQXBwcy4g\n' +
              'KGluIGRldmVsb3BtZW50KQoKIVtpbWFnZV0oaHR0cHM6Ly91c2VyLWltYWdl\n' +
              'cy5naXRodWJ1c2VyY29udGVudC5jb20vMjQ4MDg3OS8xNzM1NDg3ODUtYzYx\n' +
              'YWM5NzYtNzUxZS00YTFmLWJhMjgtMTUxNGI0NGQ1MzllLnBuZykKCiMgQ29u\n' +
              'dHJpYnV0aW5nClBsZWFzZSBqb2luIGluIGNyZWF0aW5nIEJsZHJzISAgQ29t\n' +
              'ZSBjaGF0IHdpdGggdXMgYXQgdGhlIFtCbGRycyBEaXNjb3JkXShodHRwczov\n' +
              'L2Rpc2NvcmQuZ2cvYXBXSGZEdGtKcykuCgpJZiB5b3UgaGF2ZSBpZGVhcyBv\n' +
              'ciBpc3N1ZXMsIHBsZWFzZSBmaWxlIHRoZW0gaW4gb3VyIEdpdEh1YiBbaXNz\n' +
              'dWVzXShodHRwczovL2dpdGh1Yi5jb20vYmxkcnMtYWkvU2hhcmUvaXNzdWVz\n' +
              'KSBwYWdlLCBvciBtYWlsIGluZm9AYmxkcnMuYWkuCgojIyBEb25hdGlvbnMg\n' +
              'CklmIHlvdSB1c2UgQmxkcnMgZm9yIHByaXZhdGUgaG9zdGluZywgcGxlYXNl\n' +
              'IGNvbnRyaWJ1dGUgdG8gdGhlIFtCbGRycyBPcGVuIENvbGxlY3RpdmUgcHJv\n' +
              'amVjdF0oaHR0cHM6Ly9vcGVuY29sbGVjdGl2ZS5jb20vYmxkcnMpLgoKIyMg\n' +
              'RGV2ZWxvcG1lbnQKQmxkcnMgaXMgb3BlbiBzb3VyY2UgYW5kIHdlJ2QgYXBw\n' +
              'cmVjaWF0ZSB5b3VyIGhlbHAuCi0gW1Byb2plY3RzXShodHRwczovL2dpdGh1\n' +
              'Yi5jb20vb3Jncy9ibGRycy1haS9wcm9qZWN0cz9xdWVyeT1pcyUzQW9wZW4m\n' +
              'dHlwZT1iZXRhKQotIFtEZXNpZ24gRG9jXShodHRwczovL2dpdGh1Yi5jb20v\n' +
              'YmxkcnMtYWkvU2hhcmUvd2lraS9EZXNpZ24pCi0gW0RldmVsb3BlciBHdWlk\n' +
              'ZV0oaHR0cHM6Ly9naXRodWIuY29tL2JsZHJzLWFpL1NoYXJlL3dpa2kvRGV2\n' +
              'Oi1HdWlkZSkK\n',
            encoding: 'base64',
            links: {
              self: `${GH_BASE_UNAUTHED}/repos/bldrs-ai/Share/contents/README.md?ref=main`,
              git: `${GH_BASE_UNAUTHED}/repos/bldrs-ai/Share/git/blobs/a5dd511780350dfbf2374196d8f069114a7d9205`,
              html: 'https://github.com/bldrs-ai/Share/blob/main/README.md',
            },
          }),
          {
            status: HTTP_OK,
            headers: {'content-type': 'application/json; charset=utf-8'},
          },
        )
      }),

    http.post<{org: string, repo: string}>(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/issues`, ({params}) => {
      const {org, repo} = params

      if ( !(org === 'bldrs-ai' || org === 'pablo-mayrgundter') || repo !== 'Share') {
        return new Response(
          JSON.stringify({
            message: 'Not Found',
          }),
          {
            status: HTTP_NOT_FOUND,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }

      return new Response(null, {
        status: HTTP_CREATED,
      })
    }),

    http.post<{org: string, repo: string, issueNumber: string}>(
      `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/issues/:issueNumber/comments`,
      async ({params, request}) => {
        const {org, repo, issueNumber} = params

        if (org !== 'pablo-mayrgundter' || repo !== 'Share' || !issueNumber) {
          return new Response(null, {status: HTTP_NOT_FOUND})
        }
        // GitHub answers 201 with the new comment, which the composer reads
        // (`id`, `body`, `created_at`, `user.login`, `user.avatar_url`); an
        // empty 201 made NoteCardCreate#createNewComment throw on `res.data`.
        // The avatar is empty so the row shows the author's initial and the
        // run stays off the network, like the fixture comments, which have
        // none.
        const {body} = await request.json() as {body: string}
        const id = POSTED_COMMENT_ID_BASE + nextPostedCommentId++
        const comment = {
          id,
          url: `${request.url.replace(/\/issues\/\d+\/comments$/, '/issues/comments')}/${id}`,
          html_url: `https://github.com/${org}/${repo}/issues/${issueNumber}#issuecomment-${id}`,
          body,
          user: {login: 'cypresstester', id: 1234567, avatar_url: '', type: 'User'},
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          author_association: 'OWNER',
        }
        postedComments[issueNumber] = [...(postedComments[issueNumber] || []), comment]
        return Response.json(comment, {status: HTTP_CREATED})
      }),

    http.patch<{org: string, repo: string, issueNumber: string}>(
      `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/issues/:issueNumber`,
      ({params}) => {
        const {org, repo} = params

        if (org !== 'pablo-mayrgundter' || repo !== 'Share' ) {
          return new Response(
            JSON.stringify({
              message: 'Not Found',
            }),
            {
              status: HTTP_NOT_FOUND,
              headers: {'Content-Type': 'application/json'},
            },
          )
        }

        return new Response(null, {
          status: HTTP_OK,
        })
      }),

    http.delete<{org: string, repo: string, commentId: string}>(
      `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/issues/comments/:commentId`,
      ({params}) => {
        const {org, repo, commentId} = params

        if (org !== 'pablo-mayrgundter' || repo !== 'Share' || !commentId) {
          return new Response(null, {status: HTTP_NOT_FOUND})
        }

        commentDeleted = true

        return new Response(null, {
          status: HTTP_NO_CONTENT,
        })
      }),

    http.patch(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:org/:repo/issues/comments/:commentId`, () => {
      return new Response(null, {
        status: HTTP_OK,
      })
    }),

    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/user/orgs`, ({request}) => {
      const authHeader = request.headers.get('authorization')

      if (!authHeader) {
        return new Response(
          JSON.stringify({
            message: 'Requires authentication',
            documentation_url: 'https://docs.github.com/http/reference/orgs#list-organizations-for-the-authenticated-user',
          }),
          {
            status: HTTP_AUTHORIZATION_REQUIRED,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }

      return new Response(
        JSON.stringify(MOCK_ORGANIZATIONS.data),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/user/repos`, () => {
      return new Response(
        JSON.stringify(MOCK_USER_REPOSITORIES.data),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    // Serves the OAuthScopes probe: the X-OAuth-Scopes header mirrors what
    // GitHub reports on every authenticated response.
    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/user`, ({request}) => {
      if (!request.headers.get('authorization')) {
        return new Response(null, {status: HTTP_AUTHORIZATION_REQUIRED})
      }
      return new Response(
        JSON.stringify({login: 'cypresstester'}),
        {
          status: HTTP_OK,
          headers: {
            'Content-Type': 'application/json',
            'X-OAuth-Scopes': 'public_repo, read:org, read:user, user:email',
          },
        },
      )
    }),

    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/orgs/bldrs-ai/repos`, () => {
      // GitHub's `GET /orgs/{org}/repos` returns a bare array (as does the
      // `/user/repos` handler above) — not a `{data: [...]}` envelope.
      return new Response(
        JSON.stringify([MOCK_REPOSITORY]),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/contents`, () => {
      return new Response(
        JSON.stringify(MOCK_FILES.data),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/branches`, () => {
      return new Response(
        JSON.stringify(MOCK_BRANCHES.data),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    http.get<{owner: string, repo: string}>(
      `${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/commits`,
      ({params, request}) => {
        const path = new URL(request.url).searchParams.get('path')
        if (params.owner === 'bldrs-ai' && params.repo === 'test-models' &&
            path?.replace(/^\//, '') === VERSION_HISTORY_PATH) {
          return Response.json(versionCommits(isAdvancedVersionHead()))
        }
        // Directly check params for 'failurecaseowner' and 'failurecaserepo'
        if (params.owner === 'failurecaseowner' && params.repo === 'failurecaserepo') {
          return new Response(
            JSON.stringify({sha: 'error'}),
            {
              status: HTTP_NOT_FOUND,
              headers: {'Content-Type': 'application/json'},
            },
          )
        // Handle non existent file request
        } else if (params.owner === 'nonexistentowner' && params.repo === 'nonexistentrepo') {
          return new Response(
            JSON.stringify([]),
            {
              status: HTTP_OK,
              headers: {'Content-Type': 'application/json'},
            },
          )
        // Handle unauthenticated case
        } else if (params.owner === 'unauthedcaseowner' && params.repo === 'unauthedcaserepo' ) {
          const requestUrl = request.url.toString()

          if ( requestUrl.includes(GH_BASE_AUTHED)) {
            return new Response(
              JSON.stringify({sha: 'error'}),
              {
                status: HTTP_NOT_FOUND,
                headers: {'Content-Type': 'application/json'},
              },
            )
          } else {
            return new Response(
              JSON.stringify(MOCK_COMMITS.data),
              {
                status: HTTP_OK,
                headers: {'Content-Type': 'application/json'},
              },
            )
          }
        // Handle authenticated case
        } else if (params.owner === 'authedcaseowner' && params.repo === 'authedcaserepo' ) {
          const requestUrl = request.url.toString()

          if ( requestUrl.includes(GH_BASE_UNAUTHED)) {
            return new Response(
              JSON.stringify({sha: 'error'}),
              {
                status: HTTP_NOT_FOUND,
                headers: {'Content-Type': 'application/json'},
              },
            )
          } else {
            return new Response(
              JSON.stringify(MOCK_COMMITS.data),
              {
                status: HTTP_OK,
                headers: {'Content-Type': 'application/json'},
              },
            )
          }
        }
        // For all other cases, return a success response
        return new Response(
          JSON.stringify(MOCK_COMMITS.data),
          {
            status: HTTP_OK,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }),


    /* Begin support for GitHub commitFile.  HTTP_BAD_REQUEST(400) is
     * used to indicate missing args, tho we're not sure what actual
     * GH returns for the various cases. */

    // octokit.http.git.getRef
    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/git/ref/:ref`, () => {
      return new Response(
        JSON.stringify({object: {sha: 'parentSha'}}),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    // octokit.http.git.getCommit
    http.get(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/git/commits/:commit_sha`, () => {
      return new Response(
        JSON.stringify({tree: {sha: 'treeSha'}}),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    // octokit.http.git.createBlob
    http.post(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/git/blobs`, async ({request}) => {
      const {content, encoding} = await request.json() as {content?: string, encoding?: string}
      if (content === undefined || encoding === undefined) {
        return new Response(
          JSON.stringify({success: false}),
          {
            status: HTTP_BAD_REQUEST,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }
      return new Response(
        JSON.stringify({sha: 'blobSha'}),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    // octokit.http.git.createTree
    http.post(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/git/trees`, async ({request}) => {
      // eslint-disable-next-line camelcase
      const {base_tree, tree} = await request.json() as {base_tree?: string, tree?: unknown}
      // eslint-disable-next-line camelcase
      if (base_tree === undefined || tree === undefined) {
        return new Response(
          JSON.stringify({success: false}),
          {
            status: HTTP_BAD_REQUEST,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }
      return new Response(
        JSON.stringify({sha: 'newTreeSha'}),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    // octokit.http.git.createCommit
    http.post(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/git/commits`, async ({request}) => {
      const {message, tree, parents} = await request.json() as {message?: string, tree?: string, parents?: unknown[]}
      if (message === undefined || tree === undefined || parents === undefined) {
        return new Response(
          JSON.stringify({success: false}),
          {
            status: HTTP_BAD_REQUEST,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }
      return new Response(
        JSON.stringify({sha: MOCK_SAVED_COMMIT_SHA}),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),

    // octokit.http.git.updateRef
    http.patch(`${authed ? GH_BASE_AUTHED : GH_BASE_UNAUTHED}/repos/:owner/:repo/git/refs/:ref`, async ({request}) => {
      const {sha} = await request.json() as {sha?: string}
      if (sha === undefined) {
        return new Response(
          JSON.stringify({success: false}),
          {
            status: HTTP_BAD_REQUEST,
            headers: {'Content-Type': 'application/json'},
          },
        )
      }
      return new Response(
        JSON.stringify({sha: 'smth'}),
        {
          status: HTTP_OK,
          headers: {'Content-Type': 'application/json'},
        },
      )
    }),
  ]
}


/**
 * The clean browser in the revision E2E sees a newer upstream head. Fixed
 * refs still resolve to the same fixture in either browser.
 *
 * @return Whether this browser sees the advanced mock branch.
 */
function isAdvancedVersionHead() {
  return typeof document !== 'undefined' &&
    document.cookie.split('; ').includes(`${ADVANCED_HEAD_COOKIE}=1`)
}
