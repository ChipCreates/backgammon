import { useEffect, useRef, useState } from 'react';
import {
  MAX_OPPONENTS,
  MAX_PROFILES,
  activeOpponent,
  activeProfile,
  addOpponent,
  addProfile,
  deleteOpponent,
  deleteProfile,
  renameOpponent,
  renameProfile,
  setActiveOpponent,
  setActiveProfile,
  type ProfilesStore,
} from '../game/profiles';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

interface ProfilesProps {
  profiles: ProfilesStore;
  onChange: (next: ProfilesStore) => void;
  /** Corrupt-store notice from the app boot (if any). */
  notice: string | null;
}

type EntityKind = 'profile' | 'opponent';

interface Editing {
  kind: EntityKind;
  id: string;
}

interface PendingDelete {
  kind: EntityKind;
  id: string;
  name: string;
}

/**
 * #/profiles — local players and named computer opponents. Names are labels on
 * this device; no accounts, network, ELO or stats. Every mutation goes through
 * the pure helpers in game/profiles.ts (which validate + return clear errors).
 */
export function Profiles({ profiles, onChange, notice }: ProfilesProps) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [editValue, setEditValue] = useState('');
  const [addProfileValue, setAddProfileValue] = useState('');
  const [addOpponentValue, setAddOpponentValue] = useState('');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [opponentError, setOpponentError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  const activeP = activeProfile(profiles);
  const activeO = activeOpponent(profiles);
  const atProfileLimit = profiles.profiles.length >= MAX_PROFILES;
  const atOpponentLimit = profiles.opponents.length >= MAX_OPPONENTS;

  useEffect(() => {
    if (editing === null) {
      return;
    }
    const input = editInputRef.current;
    if (input !== null) {
      input.focus();
      input.select();
    }
  }, [editing]);

  const setError = (kind: EntityKind, error: string | null) => {
    if (kind === 'profile') {
      setProfileError(error);
    } else {
      setOpponentError(error);
    }
  };

  const startEdit = (kind: EntityKind, id: string, name: string) => {
    setEditing({ kind, id });
    setEditValue(name);
    setError(kind, null);
  };

  const cancelEdit = () => {
    setEditing(null);
    setEditValue('');
    setProfileError(null);
    setOpponentError(null);
  };

  const saveEdit = () => {
    if (editing === null) {
      return;
    }
    const result =
      editing.kind === 'profile'
        ? renameProfile(profiles, editing.id, editValue)
        : renameOpponent(profiles, editing.id, editValue);
    if (!result.ok) {
      setError(editing.kind, result.error);
      return;
    }
    onChange(result.store);
    setEditing(null);
    setEditValue('');
    setError(editing.kind, null);
  };

  const submitAddProfile = () => {
    const result = addProfile(profiles, addProfileValue);
    if (!result.ok) {
      setProfileError(result.error);
      return;
    }
    onChange(result.store);
    setAddProfileValue('');
    setProfileError(null);
  };

  const submitAddOpponent = () => {
    const result = addOpponent(profiles, addOpponentValue);
    if (!result.ok) {
      setOpponentError(result.error);
      return;
    }
    onChange(result.store);
    setAddOpponentValue('');
    setOpponentError(null);
  };

  const useProfile = (id: string) => {
    const result = setActiveProfile(profiles, id);
    if (result.ok) {
      onChange(result.store);
      setProfileError(null);
    } else {
      setProfileError(result.error);
    }
  };

  const useOpponent = (id: string) => {
    const result = setActiveOpponent(profiles, id);
    if (result.ok) {
      onChange(result.store);
      setOpponentError(null);
    } else {
      setOpponentError(result.error);
    }
  };

  const confirmDelete = () => {
    if (pendingDelete === null) {
      return;
    }
    const { kind, id } = pendingDelete;
    const result = kind === 'profile' ? deleteProfile(profiles, id) : deleteOpponent(profiles, id);
    if (result.ok) {
      onChange(result.store);
      setError(kind, null);
      if (editing !== null && editing.id === id) {
        setEditing(null);
        setEditValue('');
      }
    } else {
      setError(kind, result.error);
    }
    setPendingDelete(null);
  };

  const cancelDelete = () => setPendingDelete(null);

  return (
    <div className="screen profiles-screen" data-testid="profiles-screen">
      <div className="screen-inner">
        <SiteHeader route="profiles" activeProfileName={activeP.name} />
        <main className="profiles-main">
          <header className="profiles-head">
            <div>
              <h1 className="page-title">Local profiles</h1>
              <p className="page-lede">
                Names live on this device — no accounts, no network, no ratings. Pick who is playing, or add a name
                for a computer opponent.
              </p>
            </div>
            <a className="btn btn--ghost btn--sm" href="#/lobby">
              <Icon name="home" size={16} />
              Back to lobby
            </a>
          </header>

          {notice !== null && (
            <div className="notice notice--alert" role="alert">
              <Icon name="info" size={18} />
              <span>{notice}</span>
            </div>
          )}

          <div className="profiles-grid">
            <section className="card profiles-card" aria-labelledby="profiles-players-title">
              <header className="profiles-card-head">
                <div className="profiles-card-title-row">
                  <span className="profiles-card-icon" aria-hidden="true">
                    <Icon name="users" size={18} />
                  </span>
                  <div>
                    <h2 className="card-title" id="profiles-players-title">
                      Players on this device
                    </h2>
                    <p className="card-sub">The active player sits on the ivory side and is shown in the header.</p>
                  </div>
                </div>
                <span className="profiles-count mono" data-testid="profile-count">
                  {profiles.profiles.length} of {MAX_PROFILES}
                </span>
              </header>

              <ul className="entity-list" aria-label="Local players">
                {profiles.profiles.map((profile, index) => {
                  const active = profile.id === activeP.id;
                  const isEditing = editing !== null && editing.kind === 'profile' && editing.id === profile.id;
                  return (
                    <li
                      key={profile.id}
                      className={`entity-row${active ? ' is-active' : ''}${isEditing ? ' is-editing' : ''}`}
                      data-testid="profile-row"
                      data-profile-name={profile.name}
                      data-profile-id={profile.id}
                      data-active={active ? 'true' : 'false'}
                    >
                      {isEditing ? (
                        <div className="entity-edit">
                          <span
                            className={`entity-avatar checker-disc checker-disc--${index % 2 === 0 ? 'white' : 'black'}`}
                            aria-hidden="true"
                          />
                          <label className="sr-only" htmlFor={`profile-rename-${profile.id}`}>
                            New name for {profile.name}
                          </label>
                          <input
                            id={`profile-rename-${profile.id}`}
                            ref={editInputRef}
                            className="input entity-input"
                            data-testid="profile-name-input"
                            type="text"
                            value={editValue}
                            autoComplete="off"
                            spellCheck={false}
                            aria-invalid={profileError !== null}
                            aria-describedby={profileError !== null ? 'profile-error' : undefined}
                            onChange={(event) => setEditValue(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                saveEdit();
                              } else if (event.key === 'Escape') {
                                event.preventDefault();
                                cancelEdit();
                              }
                            }}
                          />
                          <div className="entity-edit-actions">
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              data-testid="profile-name-save"
                              onClick={saveEdit}
                            >
                              <Icon name="check" size={15} />
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              data-testid="profile-name-cancel"
                              onClick={cancelEdit}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <span
                            className={`entity-avatar checker-disc checker-disc--${index % 2 === 0 ? 'white' : 'black'}`}
                            aria-hidden="true"
                          />
                          <div className="entity-info">
                            <div className="entity-name-row">
                              <span className="entity-name">{profile.name}</span>
                              {active && (
                                <span className="entity-badge entity-badge--active">
                                  <span className="badge-dot" aria-hidden="true" />
                                  Active
                                </span>
                              )}
                            </div>
                            <span className="entity-sub">Local player</span>
                          </div>
                          <div className="entity-actions">
                            <button
                              type="button"
                              className={`btn btn--sm entity-btn${active ? '' : ' btn--secondary'}`}
                              data-testid="profile-use"
                              aria-pressed={active}
                              disabled={active}
                              onClick={() => useProfile(profile.id)}
                              aria-label={active ? `${profile.name} is the active player` : `Play as ${profile.name}`}
                            >
                              {active ? 'Playing' : 'Play as'}
                            </button>
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm entity-btn"
                              data-testid="profile-rename"
                              onClick={() => startEdit('profile', profile.id, profile.name)}
                              aria-label={`Rename ${profile.name}`}
                            >
                              <Icon name="pencil" size={14} />
                              Rename
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm entity-btn entity-btn--danger"
                              data-testid="profile-delete"
                              disabled={profiles.profiles.length <= 1}
                              onClick={() => setPendingDelete({ kind: 'profile', id: profile.id, name: profile.name })}
                              aria-label={`Delete ${profile.name}`}
                              title={
                                profiles.profiles.length <= 1
                                  ? 'You need at least one local player'
                                  : `Delete ${profile.name}`
                              }
                            >
                              <Icon name="trash" size={14} />
                              Delete
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>

              {profileError !== null && (
                <p className="form-error" id="profile-error" data-testid="profile-error" role="alert" aria-live="assertive">
                  {profileError}
                </p>
              )}

              <form
                className="add-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitAddProfile();
                }}
              >
                <label className="sr-only" htmlFor="profile-add-input">
                  New player name
                </label>
                <input
                  id="profile-add-input"
                  className="input add-input"
                  data-testid="profile-add-input"
                  type="text"
                  value={addProfileValue}
                  placeholder={atProfileLimit ? 'Player limit reached' : 'Add a player name'}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={atProfileLimit}
                  aria-describedby={atProfileLimit ? 'profile-limit' : undefined}
                  onChange={(event) => setAddProfileValue(event.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn--secondary add-submit"
                  data-testid="profile-add-submit"
                  disabled={atProfileLimit}
                >
                  <Icon name="plus" size={16} />
                  Add player
                </button>
              </form>
              {atProfileLimit && (
                <p className="form-note" id="profile-limit" data-testid="profile-limit">
                  You can keep up to {MAX_PROFILES} local players. Delete one to add another.
                </p>
              )}
            </section>

            <section className="card profiles-card" aria-labelledby="profiles-opponents-title">
              <header className="profiles-card-head">
                <div className="profiles-card-title-row">
                  <span className="profiles-card-icon" aria-hidden="true">
                    <Icon name="cpu" size={18} />
                  </span>
                  <div>
                    <h2 className="card-title" id="profiles-opponents-title">
                      Computer opponents
                    </h2>
                    <p className="card-sub">
                      Casual local opponents. Add a name here; it appears on the table and in the Lobby list.
                    </p>
                  </div>
                </div>
                <span className="profiles-count mono" data-testid="opponent-count">
                  {profiles.opponents.length} of {MAX_OPPONENTS}
                </span>
              </header>

              <ul className="entity-list" aria-label="Computer opponents">
                {profiles.opponents.map((opponent) => {
                  const active = opponent.id === activeO.id;
                  const isEditing = editing !== null && editing.kind === 'opponent' && editing.id === opponent.id;
                  return (
                    <li
                      key={opponent.id}
                      className={`entity-row${active ? ' is-active' : ''}${isEditing ? ' is-editing' : ''}`}
                      data-testid="opponent-row"
                      data-opponent-name={opponent.name}
                      data-opponent-id={opponent.id}
                      data-active={active ? 'true' : 'false'}
                    >
                      {isEditing ? (
                        <div className="entity-edit">
                          <span className="entity-avatar entity-avatar--bot" aria-hidden="true">
                            <Icon name="cpu" size={18} />
                          </span>
                          <label className="sr-only" htmlFor={`opponent-rename-${opponent.id}`}>
                            New name for {opponent.name}
                          </label>
                          <input
                            id={`opponent-rename-${opponent.id}`}
                            ref={editInputRef}
                            className="input entity-input"
                            data-testid="opponent-name-input"
                            type="text"
                            value={editValue}
                            autoComplete="off"
                            spellCheck={false}
                            aria-invalid={opponentError !== null}
                            aria-describedby={opponentError !== null ? 'opponent-error' : undefined}
                            onChange={(event) => setEditValue(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                saveEdit();
                              } else if (event.key === 'Escape') {
                                event.preventDefault();
                                cancelEdit();
                              }
                            }}
                          />
                          <div className="entity-edit-actions">
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              data-testid="opponent-name-save"
                              onClick={saveEdit}
                            >
                              <Icon name="check" size={15} />
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              data-testid="opponent-name-cancel"
                              onClick={cancelEdit}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <span className="entity-avatar entity-avatar--bot" aria-hidden="true">
                            <Icon name="cpu" size={18} />
                          </span>
                          <div className="entity-info">
                            <div className="entity-name-row">
                              <span className="entity-name">{opponent.name}</span>
                              {active && (
                                <span className="entity-badge entity-badge--default">
                                  <span className="badge-dot" aria-hidden="true" />
                                  Default
                                </span>
                              )}
                              <span className="entity-badge entity-badge--soft">Casual bot</span>
                            </div>
                            <span className="entity-sub">Plays ebony · simple pip-count replies</span>
                          </div>
                          <div className="entity-actions">
                            <button
                              type="button"
                              className={`btn btn--sm entity-btn${active ? '' : ' btn--secondary'}`}
                              data-testid="opponent-use"
                              aria-pressed={active}
                              disabled={active}
                              onClick={() => useOpponent(opponent.id)}
                              aria-label={active ? `${opponent.name} is the default opponent` : `Make ${opponent.name} the default opponent`}
                            >
                              {active ? 'Default' : 'Make default'}
                            </button>
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm entity-btn"
                              data-testid="opponent-rename"
                              onClick={() => startEdit('opponent', opponent.id, opponent.name)}
                              aria-label={`Rename ${opponent.name}`}
                            >
                              <Icon name="pencil" size={14} />
                              Rename
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm entity-btn entity-btn--danger"
                              data-testid="opponent-delete"
                              disabled={profiles.opponents.length <= 1}
                              onClick={() => setPendingDelete({ kind: 'opponent', id: opponent.id, name: opponent.name })}
                              aria-label={`Delete ${opponent.name}`}
                              title={
                                profiles.opponents.length <= 1
                                  ? 'You need at least one computer opponent'
                                  : `Delete ${opponent.name}`
                              }
                            >
                              <Icon name="trash" size={14} />
                              Delete
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>

              {opponentError !== null && (
                <p
                  className="form-error"
                  id="opponent-error"
                  data-testid="opponent-error"
                  role="alert"
                  aria-live="assertive"
                >
                  {opponentError}
                </p>
              )}

              <form
                className="add-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitAddOpponent();
                }}
              >
                <label className="sr-only" htmlFor="opponent-add-input">
                  New computer opponent name
                </label>
                <input
                  id="opponent-add-input"
                  className="input add-input"
                  data-testid="opponent-add-input"
                  type="text"
                  value={addOpponentValue}
                  placeholder={atOpponentLimit ? 'Opponent limit reached' : 'Add an opponent name'}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={atOpponentLimit}
                  aria-describedby={atOpponentLimit ? 'opponent-limit' : undefined}
                  onChange={(event) => setAddOpponentValue(event.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn--secondary add-submit"
                  data-testid="opponent-add-submit"
                  disabled={atOpponentLimit}
                >
                  <Icon name="plus" size={16} />
                  Add opponent
                </button>
              </form>
              {atOpponentLimit && (
                <p className="form-note" id="opponent-limit" data-testid="opponent-limit">
                  You can keep up to {MAX_OPPONENTS} computer opponents. Delete one to add another.
                </p>
              )}
            </section>

            <aside className="card note-card profiles-note" aria-label="How names work">
              <span className="note-icon" aria-hidden="true">
                <Icon name="info" size={18} />
              </span>
              <div>
                <h2 className="note-title">How names work</h2>
                <p className="note-body">
                  A table captures the names it starts with. Renaming a player or opponent changes new tables and the
                  header immediately, while tables already in progress keep the names they began with. Everything
                  stays on this device: no accounts, no network, no ELO or rankings.
                </p>
              </div>
            </aside>
          </div>
        </main>
        <SiteFooter />
      </div>

      {pendingDelete !== null && (
        <ConfirmDialog
          title={
            pendingDelete.kind === 'profile'
              ? `Delete player “${pendingDelete.name}”?`
              : `Delete opponent “${pendingDelete.name}”?`
          }
          body={
            <>
              <p>
                {pendingDelete.kind === 'profile'
                  ? 'This removes the local profile from this device. Tables that already started keep the name they captured.'
                  : 'This removes the computer opponent from this device. Tables that already started keep the name they captured.'}
              </p>
              <p className="confirm-hint">
                {pendingDelete.kind === 'profile' && activeP.id === pendingDelete.id
                  ? 'It is the active player, so another profile will become active.'
                  : pendingDelete.kind === 'opponent' && activeO.id === pendingDelete.id
                    ? 'It is the default opponent, so another opponent will become the default.'
                    : 'You can add it again later, but tables that already started are not renamed.'}
              </p>
            </>
          }
          confirmLabel={pendingDelete.kind === 'profile' ? 'Delete player' : 'Delete opponent'}
          testId="delete-entity-dialog"
          confirmTestId={pendingDelete.kind === 'profile' ? 'confirm-delete-profile' : 'confirm-delete-opponent'}
          cancelTestId={pendingDelete.kind === 'profile' ? 'cancel-delete-profile' : 'cancel-delete-opponent'}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      )}
    </div>
  );
}
