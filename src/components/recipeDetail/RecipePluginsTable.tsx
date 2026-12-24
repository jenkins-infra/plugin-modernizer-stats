import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TablePagination from '@mui/material/TablePagination';
import TextField from '@mui/material/TextField';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import FormControl from '@mui/material/FormControl';
import Chip from '@mui/material/Chip';
import type { SelectChangeEvent } from '@mui/material/Select';
import { alpha } from '@mui/material/styles';
import type { RecipeReport } from '../../types';
import { colors } from '../../theme';
import { formatTimestamp } from '../../util/format';

const cellSx = {
  color: colors.text.muted,
  fontSize: '0.85rem',
  borderColor: colors.border.default,
  py: 1.5,
} as const;

const headerCellSx = {
  color: colors.text.muted,
  fontWeight: 600,
  fontSize: '0.8rem',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  borderColor: colors.border.default,
  bgcolor: colors.bg.paper,
} as const;

function statusConfig(status: string): { label: string; color: string } {
  if (status === 'success') return { label: '\u2713 Success', color: colors.success.light };
  if (status === 'fail') return { label: '\u2717 Failed', color: colors.error.light };
  return { label: '? Unknown', color: colors.text.muted };
}

const ROWS_PER_PAGE_OPTIONS = [25, 50, 100];

type StatusFilter = 'all' | 'success' | 'fail' | 'unknown';

interface RecipePluginsTableProps {
  recipe: RecipeReport;
}

export default function RecipePluginsTable({ recipe }: RecipePluginsTableProps) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);

  const sorted = useMemo(
    () => [...recipe.plugins].sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    [recipe.plugins]
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return sorted.filter((p) => {
      if (needle && !p.pluginName.toLowerCase().includes(needle)) return false;
      if (statusFilter === 'success' && p.status !== 'success') return false;
      if (statusFilter === 'fail' && p.status !== 'fail') return false;
      if (statusFilter === 'unknown' && (p.status === 'success' || p.status === 'fail')) return false;
      return true;
    });
  }, [sorted, search, statusFilter]);

  const paged = useMemo(
    () => filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage),
    [filtered, page, rowsPerPage]
  );

  if (sorted.length === 0) return null;

  return (
    <Box
      sx={{
        bgcolor: colors.bg.paper,
        borderRadius: '12px',
        border: `1px solid ${colors.border.default}`,
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          px: { xs: 2, sm: 3 },
          pt: 2.5,
          pb: 1.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 1.5,
        }}
      >
        <Typography sx={{ fontSize: '1.125rem', fontWeight: 600, color: colors.text.dark }}>
          Affected Plugins ({sorted.length})
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            placeholder="Filter plugins…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            slotProps={{ htmlInput: { 'aria-label': 'Filter affected plugins' } }}
            sx={{
              minWidth: 180,
              '& .MuiOutlinedInput-root': {
                color: colors.text.dark,
                fontSize: '0.85rem',
                borderRadius: '8px',
                '& fieldset': { borderColor: colors.border.default },
                '&:hover fieldset': { borderColor: colors.border.hover },
                '&.Mui-focused fieldset': { borderColor: colors.primary.dark },
              },
            }}
          />
          <FormControl size="small" sx={{ minWidth: 120 }}>
            <Select
              value={statusFilter}
              onChange={(e: SelectChangeEvent) => {
                setStatusFilter(e.target.value as StatusFilter);
                setPage(0);
              }}
              inputProps={{ 'aria-label': 'Filter plugin status' }}
              sx={{
                color: colors.text.dark,
                fontSize: '0.85rem',
                borderRadius: '8px',
                '& .MuiOutlinedInput-notchedOutline': { borderColor: colors.border.default },
                '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: colors.border.hover },
                '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: colors.primary.dark },
              }}
            >
              <MenuItem value="all">All</MenuItem>
              <MenuItem value="success">Success</MenuItem>
              <MenuItem value="fail">Failed</MenuItem>
              <MenuItem value="unknown">Unknown</MenuItem>
            </Select>
          </FormControl>
        </Box>
      </Box>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={headerCellSx}>Plugin</TableCell>
              <TableCell sx={headerCellSx} align="center">
                Status
              </TableCell>
              <TableCell sx={headerCellSx} align="right">
                Date
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {paged.length === 0 ? (
              <TableRow>
                <TableCell colSpan={3} sx={{ ...cellSx, textAlign: 'center', py: 3 }}>
                  No matching plugins
                </TableCell>
              </TableRow>
            ) : (
              paged.map((p, i) => {
                const { label, color } = statusConfig(p.status);
                const dest = `/plugins/${encodeURIComponent(p.pluginName)}`;
                return (
                  <TableRow
                    key={`${p.pluginName}-${i}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(dest)}
                    onKeyDown={(e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(dest);
                      }
                    }}
                    sx={{
                      cursor: 'pointer',
                      '&:hover': { bgcolor: colors.bg.hoverSubtle },
                      '&:focus-visible': { outline: `2px solid ${colors.primary.dark}`, outlineOffset: -2 },
                    }}
                  >
                    <TableCell sx={{ ...cellSx, color: colors.primary.dark, fontWeight: 500 }}>
                      {p.pluginName}
                    </TableCell>
                    <TableCell sx={cellSx} align="center">
                      <Chip
                        label={label}
                        size="small"
                        sx={{
                          bgcolor: alpha(color, 0.15),
                          color,
                          border: `1px solid ${alpha(color, 0.3)}`,
                          fontWeight: 600,
                          fontSize: '0.75rem',
                        }}
                      />
                    </TableCell>
                    <TableCell sx={{ ...cellSx, fontFamily: 'monospace' }} align="right">
                      {formatTimestamp(p.timestamp)}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {filtered.length > ROWS_PER_PAGE_OPTIONS[0] || page > 0 ? (
        <TablePagination
          component="div"
          count={filtered.length}
          page={page}
          onPageChange={(_, nextPage) => setPage(nextPage)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={(e) => {
            setRowsPerPage(parseInt(e.target.value, 10));
            setPage(0);
          }}
          rowsPerPageOptions={ROWS_PER_PAGE_OPTIONS}
          sx={{ color: colors.text.muted, borderTop: `1px solid ${colors.border.default}` }}
        />
      ) : null}
    </Box>
  );
}
