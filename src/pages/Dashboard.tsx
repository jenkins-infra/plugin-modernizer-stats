import { useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';
import { colors } from '../theme';
import { useSummary } from '../hooks/useMetadata';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import ErrorBanner from '../components/common/ErrorBanner';
import {
  DataFreshnessBanner,
  StatCards,
  ChartsRow,
  TimelineTags,
  TopFailingRecipes,
  FooterSummary,
} from '../components/dashboard';

export default function Dashboard() {
  useDocumentTitle('Dashboard');
  const navigate = useNavigate();
  const { data, error, loading } = useSummary();

  const overview = data?.overview ?? null;
  const successRate = overview ? overview.successRate.toFixed(1) : '0';

  const recipesStats = useMemo(() => data?.recipes ?? [], [data]);

  const handleRetry = useCallback(() => {
    window.location.reload();
  }, []);

  const migrationStatusOption = useMemo(() => {
    if (!overview) return {};
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: '0%', textStyle: { color: colors.text.body } },
      series: [
        {
          name: 'Status',
          type: 'pie',
          radius: ['40%', '70%'],
          avoidLabelOverlap: false,
          itemStyle: { borderRadius: 10, borderColor: colors.bg.paper, borderWidth: 2 },
          label: { show: false, position: 'center' },
          emphasis: { label: { show: true, fontSize: 18, fontWeight: 'bold' } },
          labelLine: { show: false },
          data: [
            { value: overview.successfulMigrations, name: 'Success', itemStyle: { color: colors.success.light } },
            { value: overview.failedMigrations, name: 'Failed', itemStyle: { color: colors.error.light } },
          ],
        },
      ],
    };
  }, [overview]);

  const topRecipes = useMemo(() => [...recipesStats].sort((a, b) => b.total - a.total).slice(0, 10), [recipesStats]);

  const topRecipesOption = useMemo(() => {
    if (topRecipes.length === 0) return {};
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: '3%', right: '4%', bottom: '3%', containLabel: true },
      xAxis: { type: 'value', axisLabel: { color: colors.text.muted } },
      yAxis: {
        type: 'category',
        data: topRecipes.map((r) => r.recipeId.split('.').pop() ?? r.recipeId),
        axisLabel: { color: colors.text.muted, width: 160, overflow: 'truncate' },
      },
      series: [
        {
          name: 'Success',
          type: 'bar',
          stack: 'total',
          cursor: 'pointer',
          data: topRecipes.map((r) => r.success),
          itemStyle: { color: colors.success.light },
        },
        {
          name: 'Failures',
          type: 'bar',
          stack: 'total',
          cursor: 'pointer',
          data: topRecipes.map((r) => r.fail),
          itemStyle: { color: colors.error.light },
        },
      ],
    };
  }, [topRecipes]);

  const topRecipesOnEvents = useMemo(
    () => ({
      click: (params: { dataIndex?: number }) => {
        const recipe = params.dataIndex !== undefined ? topRecipes[params.dataIndex] : undefined;
        if (recipe) navigate(`/recipes/${encodeURIComponent(recipe.recipeId)}`);
      },
    }),
    [topRecipes, navigate]
  );

  const timelineOption = useMemo(() => {
    if (!data?.timeline || data.timeline.length === 0) return null;
    return {
      tooltip: { trigger: 'axis' },
      legend: { bottom: '0%', textStyle: { color: colors.text.body } },
      grid: { left: '3%', right: '4%', bottom: '15%', containLabel: true },
      xAxis: {
        type: 'category',
        data: data.timeline.map((t) => t.month),
        axisLabel: { color: colors.text.muted, rotate: 45 },
      },
      yAxis: { type: 'value', axisLabel: { color: colors.text.muted } },
      series: [
        {
          name: 'Success',
          type: 'bar',
          stack: 'total',
          data: data.timeline.map((t) => t.success),
          itemStyle: { color: colors.success.light },
        },
        {
          name: 'Failed',
          type: 'bar',
          stack: 'total',
          data: data.timeline.map((t) => t.fail),
          itemStyle: { color: colors.error.light },
        },
      ],
    };
  }, [data]);

  const tagsOption = useMemo(() => {
    if (!data?.tags || data.tags.length === 0) return null;
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: '0%', textStyle: { color: colors.text.body } },
      series: [
        {
          name: 'Tags',
          type: 'pie',
          radius: ['35%', '65%'],
          roseType: 'area',
          itemStyle: { borderRadius: 8, borderColor: colors.bg.paper, borderWidth: 2 },
          label: { show: true, color: colors.text.muted, fontSize: 11 },
          data: data.tags.map((t, i) => ({
            value: t.count,
            name: t.tag,
            itemStyle: { color: colors.chart.tagsPalette[i % colors.chart.tagsPalette.length] },
          })),
        },
      ],
    };
  }, [data]);

  const topFailingRecipes = useMemo(() => {
    if (!data?.failuresByRecipe) return [];
    const byId = new Map(recipesStats.map((r) => [r.recipeId, r]));
    return data.failuresByRecipe.slice(0, 8).map((entry) => {
      const recipe = byId.get(entry.recipeId);
      return {
        recipeId: entry.recipeId,
        failures: entry.failures,
        successCount: recipe?.success ?? 0,
        failureCount: recipe?.fail ?? entry.failures,
      };
    });
  }, [data, recipesStats]);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <Skeleton variant="rounded" height={50} sx={{ bgcolor: colors.bg.paper, borderRadius: '12px' }} />
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
          {Array.from({ length: 4 }).map((_, i) => (
            <Box key={i} sx={{ flex: '1 1 160px', minWidth: 0 }}>
              <Skeleton variant="rounded" height={90} sx={{ bgcolor: colors.bg.paper, borderRadius: '12px' }} />
            </Box>
          ))}
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
          <Box sx={{ flex: '1 1 340px' }}>
            <Skeleton variant="rounded" height={400} sx={{ bgcolor: colors.bg.paper, borderRadius: '12px' }} />
          </Box>
          <Box sx={{ flex: '1 1 340px' }}>
            <Skeleton variant="rounded" height={400} sx={{ bgcolor: colors.bg.paper, borderRadius: '12px' }} />
          </Box>
        </Box>
      </Box>
    );
  }

  if (error || !data || !overview) {
    return (
      <ErrorBanner
        title="Unable to fetch data"
        message="The dashboard data could not be loaded."
        onRetry={handleRetry}
      />
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <DataFreshnessBanner generatedAt={data.generatedAt} />
      <StatCards overview={overview} />
      <ChartsRow
        migrationStatusOption={migrationStatusOption}
        topRecipesOption={topRecipesOption}
        topRecipesOnEvents={topRecipesOnEvents}
      />
      <TimelineTags timelineOption={timelineOption} tagsOption={tagsOption} />
      <TopFailingRecipes recipes={topFailingRecipes} />
      <FooterSummary successRate={successRate} recipesCount={recipesStats.length} pullRequests={data.pullRequests} />
    </Box>
  );
}
