import { Navigate, Outlet } from 'react-router-dom';
import { useFeatures } from '../../lib/features';
import { PATH_HOME } from '../../lib/routes';

/** Route wrapper for /games/*: the pages exist only while the `games` feature flag is on. */
export function GamesGate() {
  const { features, loading } = useFeatures();
  // The policy is read asynchronously; deciding before it arrives would bounce a deep link to Home.
  if (loading) return null;
  return features.games ? <Outlet /> : <Navigate to={PATH_HOME} replace />;
}
