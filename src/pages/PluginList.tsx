import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import FormControl from '@mui/material/FormControl';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import type { SelectChangeEvent } from '@mui/material/Select';
import { useAllPlugins } from '../hooks/useMetadata';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { deriveStatus } from '../util/pluginStatus';
import { colors } from '../theme';
import type { PluginReport, PluginStatusColor } from '../types';
import { SkeletonList } from '../components/common/Skeleton';
import ErrorBanner from '../components/common/ErrorBanner';
import PluginStatusCards from '../components/pluginList/PluginStatusCards';
import PluginSearchBar from '../components/pluginList/PluginSearchBar';
import PluginVirtualList from '../components/pluginList/PluginVirtualList';

type FilterKey = 'all' | PluginStatusColor;
type SortKey = 'name' | 'migrations-desc' | 'failures-desc' | 'latest-desc';

const VALID_FILTERS = new Set<FilterKey>(['all', 'green', 'red', 'blue', 'yellow', 'white']);
const VALID_SORTS = new Set<SortKey>(['name', 'migrations-desc', 'failures-desc', 'latest-desc']);

function parseFilter(value: string | null): FilterKey {
  return value && VALID_FILTERS.has(value as FilterKey) ? (value as FilterKey) : 'all';
}

function parseSort(value: string | null): SortKey {
  return value && VALID_SORTS.has(value as SortKey) ? (value as SortKey) : 'name';
}

const SORT_COMPARATORS: Record<SortKey, (a: PluginReport, b: PluginReport) => number> = {
  name: (a, b) => a.pluginName.localeCompare(b.pluginName),
  'migrations-desc': (a, b) => b.totalMigrations - a.totalMigrations || a.pluginName.localeCompare(b.pluginName),
  'failures-desc': (a, b) => b.failCount - a.failCount || a.pluginName.localeCompare(b.pluginName),
  'latest-desc': (a, b) =>
    (b.latestMigration ?? '').localeCompare(a.latestMigration ?? '') || a.pluginName.localeCompare(b.pluginName),
};

function countByStatus(plugins: PluginReport[]) {
  const counts = { green: 0, red: 0, blue: 0, yellow: 0, white: 0 };
  for (const p of plugins) {
    counts[deriveStatus(p.migrations)]++;
  }
  return counts;
}

export default function PluginList() {
  useDocumentTitle('Plugins');
  const { data: plugins, error, loading } = useAllPlugins();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSearch = searchParams.get('q') ?? '';
  const [search, setSearchState] = useState(urlSearch);
  const [prevUrlSearch, setPrevUrlSearch] = useState(urlSearch);
  const statusFilter = parseFilter(searchParams.get('status'));
  const sort = parseSort(searchParams.get('sort'));

  if (urlSearch !== prevUrlSearch) {
    setPrevUrlSearch(urlSearch);
    if (urlSearch !== search) setSearchState(urlSearch);
  }

  useEffect(() => {
    const rawQ = searchParams.get('q');
    const rawStatus = searchParams.get('status');
    const rawSort = searchParams.get('sort');
    const next = new URLSearchParams(searchParams);
    let changed = false;

    if (rawQ !== null && rawQ === '') {
      next.delete('q');
      changed = true;
    }
    if (rawStatus !== null && parseFilter(rawStatus) === 'all') {
      next.delete('status');
      changed = true;
    }
    if (rawSort !== null && parseSort(rawSort) === 'name') {
      next.delete('sort');
      changed = true;
    }

    if (changed) setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const setSearch = (value: string) => {
    setSearchState(value);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set('q', value);
        else next.delete('q');
        return next;
      },
      { replace: true }
    );
  };

  const setStatusFilter = (value: FilterKey) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value !== 'all') next.set('status', value);
        else next.delete('status');
        return next;
      },
      { replace: true }
    );
  };

  const setSort = (value: SortKey) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value !== 'name') next.set('sort', value);
        else next.delete('sort');
        return next;
      },
      { replace: true }
    );
  };

  const filtered = useMemo(() => {
    if (!plugins) return [];
    const needle = search.toLowerCase();
    return plugins
      .filter((p) => {
        if (needle && !p.pluginName.toLowerCase().includes(needle)) return false;
        if (statusFilter !== 'all' && deriveStatus(p.migrations) !== statusFilter) return false;
        return true;
      })
      .sort(SORT_COMPARATORS[sort]);
  }, [plugins, search, statusFilter, sort]);

  const statusCounts = useMemo(() => (plugins ? countByStatus(plugins) : null), [plugins]);

  const clearAll = () => {
    setSearchState('');
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('q');
        next.delete('status');
        return next;
      },
      { replace: true }
    );
  };

  if (loading) return <SkeletonList />;
  if (error)
    return (
      <ErrorBanner
        title="Unable to fetch data"
        message="The plugin list could not be loaded."
        onRetry={() => window.location.reload()}
      />
    );

  return (
    <Box
      sx={{ display: 'flex', flexDirection: 'column', height: '100%', gap: { xs: 1.5, sm: 2.5 }, overflow: 'hidden' }}
    >
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, flexWrap: 'wrap' }}>
        <Typography
          variant="h5"
          sx={{ fontWeight: 700, color: colors.text.dark, fontSize: { xs: '1.25rem', sm: '1.5rem' } }}
        >
          Plugins
        </Typography>
        {plugins && (
          <Typography
            component="span"
            sx={{ color: colors.text.muted, fontSize: { xs: '0.85rem', sm: '1rem' }, fontWeight: 500 }}
          >
            {plugins.length} total
          </Typography>
        )}
      </Box>

      {statusCounts && (
        <PluginStatusCards statusCounts={statusCounts} activeFilter={statusFilter} onFilterChange={setStatusFilter} />
      )}

      <Box sx={{ display: 'flex', gap: { xs: 1, sm: 2 }, flexWrap: 'wrap', alignItems: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <PluginSearchBar
            search={search}
            onSearchChange={setSearch}
            statusFilter={statusFilter}
            onClearFilter={() => setStatusFilter('all')}
            resultCount={filtered.length}
          />
        </Box>

        <FormControl size="small" sx={{ minWidth: 170 }}>
          <Select
            value={sort}
            onChange={(e: SelectChangeEvent) => setSort(e.target.value as SortKey)}
            inputProps={{ 'aria-label': 'Sort plugins' }}
            sx={{
              color: colors.text.dark,
              bgcolor: colors.bg.paper,
              borderRadius: '10px',
              fontSize: { xs: '0.875rem', sm: '1rem' },
              '& .MuiOutlinedInput-notchedOutline': { borderColor: colors.border.default },
              '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: colors.border.hover },
              '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: colors.primary.dark },
            }}
          >
            <MenuItem value="name">Name A–Z</MenuItem>
            <MenuItem value="migrations-desc">Most Migrations</MenuItem>
            <MenuItem value="failures-desc">Most Failures</MenuItem>
            <MenuItem value="latest-desc">Recently Updated</MenuItem>
          </Select>
        </FormControl>
      </Box>

      <PluginVirtualList plugins={filtered} onClearFilters={clearAll} />
    </Box>
  );
}
