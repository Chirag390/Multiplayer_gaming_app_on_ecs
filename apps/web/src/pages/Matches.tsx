import type { MatchSummary, Page } from '@neon-arena/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { useUser } from '../auth/AuthContext';
import { PageHeader } from '../components/Bits';
import { EmptyState, ErrorNote, Loading } from '../components/Feedback';
import { MatchRow } from '../components/MatchRow';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';

export default function Matches() {
  const user = useUser();
  const first = useAsync(() => api.listMatches(), `matches:${user.id}`);
  // Pages after the first are appended here as the player asks for them.
  const [later, setLater] = useState<Page<MatchSummary> | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<ApiError | null>(null);

  const items = [...(first.data?.items ?? []), ...(later?.items ?? [])];
  const nextCursor = later ? later.nextCursor : (first.data?.nextCursor ?? null);

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.listMatches(nextCursor);
      setLater((current) => ({ items: [...(current?.items ?? []), ...page.items], nextCursor: page.nextCursor }));
    } catch (cause) {
      setMoreError(cause instanceof ApiError ? cause : new ApiError('INTERNAL_ERROR', 'Could not load more matches.'));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <>
      <PageHeader title="Match history" lead="Every ranked room you have played, newest first. Practice matches are not recorded." />

      {first.error ? (
        <ErrorNote error={first.error} onRetry={first.reload} />
      ) : !first.data ? (
        <Loading label="Loading your matches" />
      ) : items.length === 0 ? (
        <EmptyState title="No matches yet">
          <Link to="/rooms/new" className="link">
            Host a room
          </Link>{' '}
          to play your first ranked match.
        </EmptyState>
      ) : (
        <>
          <ul className="grid gap-2">
            {items.map((match) => (
              <MatchRow key={match.id} match={match} meId={user.id} />
            ))}
          </ul>

          {moreError && (
            <div className="mt-4">
              <ErrorNote error={moreError} onRetry={loadMore} />
            </div>
          )}
          {nextCursor && (
            <button type="button" className="btn btn-steel mt-4" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Show older matches'}
            </button>
          )}
        </>
      )}
    </>
  );
}
