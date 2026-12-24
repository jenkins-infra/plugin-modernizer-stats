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
import { alpha } from '@mui/material/styles';
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined';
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

const ROWS_PER_PAGE_OPTIONS = [25, 50, 100];

interface RecipeFailuresBreakdownProps {
  recipe: RecipeReport;
}

export default function RecipeFailuresBreakdown({ recipe }: RecipeFailuresBreakdownProps) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);

  const failed = useMemo(
    () => recipe.plugins.filter((p) => p.status === 'fail').sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    [recipe.plugins]
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return failed;
    return failed.filter((p) => p.pluginName.toLowerCase().includes(needle));
  }, [failed, search]);

  const paged = useMemo(
    () => filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage),
    [filtered, page, rowsPerPage]
  );

  if (failed.length === 0) return null;

  return (
    <Box
      sx={{
        bgcolor: colors.bg.paper,
        borderRadius: '12px',
        border: `1px solid ${alpha(colors.error.light, 0.3)}`,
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
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <WarningAmberOutlined sx={{ fontSize: 20, color: colors.warning.dark }} />
          <Typography sx={{ fontSize: '1.125rem', fontWeight: 600, color: colors.text.dark }}>
            Failed Plugins ({failed.length})
          </Typography>
        </Box>
        <TextField
          size="small"
          placeholder="Filter failed plugins…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          slotProps={{ htmlInput: { 'aria-label': 'Filter failed plugins' } }}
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
      </Box>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={headerCellSx}>Plugin</TableCell>
              <TableCell sx={headerCellSx} align="right">
                Date
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {paged.length === 0 ? (
              <TableRow>
                <TableCell colSpan={2} sx={{ ...cellSx, textAlign: 'center', py: 3 }}>
                  No matching failed plugins
                </TableCell>
              </TableRow>
            ) : (
              paged.map((p, i) => {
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
                    <TableCell sx={{ ...cellSx, color: colors.error.light, fontWeight: 500 }}>{p.pluginName}</TableCell>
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
