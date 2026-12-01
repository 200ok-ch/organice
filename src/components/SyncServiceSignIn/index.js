/* global process */

import React, { PureComponent, useRef, useState } from 'react';

import './stylesheet.css';

import DropboxLogo from 'url:./dropbox.svg';
import GitLabLogo from 'url:./gitlab.svg';
import ForgejoLogo from 'url:./forgejo.svg';

import { persistField } from '../../util/settings_persister';
import { dropboxRedirectUri, isNativeApp, openAuthorizationUrl } from '../../lib/native_app';
import {
  createGitlabOAuth,
  gitLabProjectIdFromURL,
} from '../../sync_backend_clients/gitlab_sync_backend_client';
import createForgejoSyncBackendClient, {
  forgejoRepositoriesFromURL,
} from '../../sync_backend_clients/forgejo_sync_backend_client';

import { DropboxAuth } from 'dropbox';
import _ from 'lodash';

function WebDAVForm() {
  const [isVisible, setIsVisible] = useState(false);
  const toggleVisible = () => setIsVisible(!isVisible);
  const [url, setUrl] = useState(process.env.REACT_APP_WEBDAV_URL);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  return (
    <div id="webdavLogin">
      <h2>
        <a href="#webdav" onClick={toggleVisible} style={{ textDecoration: 'none' }}>
          WebDAV
        </a>
      </h2>
      {isVisible && (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              persistField('authenticatedSyncService', 'WebDAV');
              persistField('webdavEndpoint', url);
              persistField('webdavUsername', username);
              persistField('webdavPassword', password);
              window.location = window.location.origin + '/';
            }}
          >
            <p>
              <label htmlFor="input-webdav-url">URL:</label>
              <input
                id="input-webdav-url"
                name="url"
                type="url"
                value={url}
                className="textfield"
                onChange={(e) => {
                  setUrl(e.target.value);
                }}
              />
            </p>
            <p>
              <label htmlFor="input-webdav-user">Username:</label>
              <input
                id="input-webdav-user"
                type="text"
                className="textfield"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                }}
              />
            </p>
            <p>
              <label htmlFor="input-webdav-password">Password:</label>
              <input
                id="input-webdav-password"
                type="password"
                className="textfield"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
              />
            </p>
            <input type="submit" value="Sign-in" />
          </form>
          <p>
            Please make sure your WebDAV backend meets the requirements as documented{' '}
            <a
              href="https://organice.200ok.ch/documentation.html#faq_webdav"
              target="_blank"
              rel="noopener noreferrer"
            >
              here
            </a>
            , especially{' '}
            <a
              href="https://organice.200ok.ch/documentation.html#webdav_cors"
              target="_blank"
              rel="noopener noreferrer"
            >
              CORS
            </a>
            .
          </p>
        </>
      )}
    </div>
  );
}

function GitLab() {
  const [isVisible, setIsVisible] = useState(false);
  const toggleVisible = () => setIsVisible(!isVisible);

  const defaultProject = 'https://gitlab.com/your/project';
  const [project, setProject] = useState(defaultProject);
  const handleSubmit = (evt) => {
    evt.preventDefault();
    const projectId = gitLabProjectIdFromURL(project);
    if (projectId) {
      persistField('authenticatedSyncService', 'GitLab');
      persistField('gitLabProject', projectId);
      createGitlabOAuth().fetchAuthorizationCode();
    } else {
      alert('Project does not appear to be a valid gitlab.com URL');
    }
  };

  return (
    <>
      <a href="#gitlab" onClick={toggleVisible}>
        <img src={GitLabLogo} alt="GitLab logo" />
      </a>
      {isVisible && (
        <form onSubmit={handleSubmit}>
          <p>
            <label htmlFor="input-gitlab-project">Project:</label>
            <input
              id="input-gitlab-project"
              type="url"
              className="textfield"
              placeholder={defaultProject}
              value={project}
              onChange={(e) => setProject(e.target.value)}
            />
          </p>
          <input type="submit" value="Sign-in" />
        </form>
      )}
    </>
  );
}

function Forgejo() {
  const [isVisible, setIsVisible] = useState(false);
  const toggleVisible = () => setIsVisible(!isVisible);

  const defaultRepository = 'https://example.com/owner/repo';
  const defaultAccessToken = 'put your forgejo access token here';
  const [repository, setRepository] = useState('');
  const [accessToken, setAccessToken] = useState('');
  // A ref, not state, so that a second submit before the next render sees it.
  const isSigningIn = useRef(false);
  const [isChecking, setIsChecking] = useState(false);

  // The client reads its configuration from the persisted fields.
  const persistFields = (fields) =>
    Object.entries(fields).forEach(([field, value]) => persistField(field, value));

  const handleSubmit = async (evt) => {
    evt.preventDefault();
    if (isSigningIn.current) {
      return;
    }
    const candidates = forgejoRepositoriesFromURL(repository);
    const token = accessToken.trim();
    if (candidates.length === 0) {
      alert('This does not appear to be a valid Forgejo repository URL');
      return;
    }
    if (!token) {
      alert('You must provide an access token');
      return;
    }
    isSigningIn.current = true;
    setIsChecking(true);
    for (const candidate of candidates) {
      persistFields({
        forgejoAccessToken: token,
        forgejoDomain: candidate.domain,
        forgejoOwner: candidate.owner,
        forgejoRepository: candidate.repository,
      });
      if (await createForgejoSyncBackendClient().isRepositoryAccessible()) {
        persistField('authenticatedSyncService', 'Forgejo');
        window.location = window.location.origin + '/';
        return;
      }
    }
    persistFields({
      forgejoAccessToken: null,
      forgejoDomain: null,
      forgejoOwner: null,
      forgejoRepository: null,
    });
    isSigningIn.current = false;
    setIsChecking(false);
    alert(
      'Could not access the repository. Check the URL and that the access token has read and write permission for repositories.'
    );
  };

  return (
    <>
      <a href="#forgejo" onClick={toggleVisible}>
        <img src={ForgejoLogo} alt="Forgejo logo" />
      </a>
      {isVisible && (
        <form onSubmit={handleSubmit}>
          <p>
            <label htmlFor="input-forgejo-repository">Repository:</label>
            <input
              id="input-forgejo-repository"
              type="url"
              className="textfield"
              placeholder={defaultRepository}
              value={repository}
              onChange={(e) => setRepository(e.target.value)}
            />
          </p>
          <p>
            <label htmlFor="input-forgejo-access-token">Access Token:</label>
            <input
              id="input-forgejo-access-token"
              type="password"
              autoComplete="off"
              className="textfield"
              placeholder={defaultAccessToken}
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
            />
          </p>
          <input type="submit" value="Sign-in" disabled={isChecking} />
        </form>
      )}
    </>
  );
}

export default class SyncServiceSignIn extends PureComponent {
  constructor(props) {
    super(props);

    _.bindAll(this, ['handleDropboxClick']);
  }

  handleDropboxClick() {
    // In the native app, this is persisted only once a code arrives
    // (`listenForDropboxRedirect`), so that a cancelled login does not
    // leave the app signed in without a token.
    if (!isNativeApp()) persistField('authenticatedSyncService', 'Dropbox');
    const REDIRECT_URI = dropboxRedirectUri();

    const dbxAuth = new DropboxAuth({
      clientId: process.env.REACT_APP_DROPBOX_CLIENT_ID,
      fetch: fetch.bind(window),
    });

    dbxAuth
      .getAuthenticationUrl(REDIRECT_URI, undefined, 'code', 'offline', undefined, undefined, true)
      .then((authUrl) => {
        persistField('codeVerifier', dbxAuth.codeVerifier);
        openAuthorizationUrl(authUrl);
      })
      .catch((error) => console.error(error));
  }

  render() {
    return (
      <div className="sync-service-sign-in-container">
        <p className="sync-service-sign-in__help-text">
          organice syncs your files with Dropbox, GitLab, Forgejo, and WebDAV.
        </p>
        <p className="sync-service-sign-in__help-text">Click to sign in with:</p>

        <div className="sync-service-container">
          <a href="#dropbox" onClick={this.handleDropboxClick}>
            <img src={DropboxLogo} alt="Dropbox logo" className="dropbox-logo" />
          </a>
        </div>

        <div className="sync-service-container">
          <GitLab />
        </div>

        <div className="sync-service-container">
          <Forgejo />
        </div>

        <div className="sync-service-container">
          <WebDAVForm />
        </div>

        <footer>
          For questions regarding synchronization back-ends, please consult the{' '}
          <a
            href="https://organice.200ok.ch/documentation.html#sync_backends"
            target="_blank"
            rel="noopener noreferrer"
          >
            documentation
          </a>
          .
        </footer>
      </div>
    );
  }
}
