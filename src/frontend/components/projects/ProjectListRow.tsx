import { ActionIcon, Badge, Box, Card, Group, Progress, Text, Tooltip } from '@mantine/core'
import { useState } from 'react'
import { TbCalendarEvent, TbLock, TbPencil, TbUsers } from 'react-icons/tb'
import { canOpenProject, lockTone } from '../../../lib/project-lock-tone'
import { computeOverdue, formatDate } from './helpers'
import classes from './lock-tone.module.css'
import { OverdueStamp } from './OverdueStamp'
import { PRIORITY_COLOR, type ProjectListItem, STATUS_COLOR } from './types'

export function ProjectListRow({
  project: p,
  isSystemAdmin: isAdmin,
  onOpen,
  onEdit,
}: {
  project: ProjectListItem
  isSystemAdmin: boolean
  onOpen?: () => void
  onEdit: () => void
}) {
  const { overdue, daysOver } = computeOverdue(p)
  // A locked project is decided by system admins only — myRole is not enough there.
  const canEdit = isAdmin || (!p.lock?.locked && (p.myRole === 'OWNER' || p.myRole === 'PM'))
  const taskDone =
    p.taskStats && p.taskStats.total > 0 ? Math.round((p.taskStats.closed / p.taskStats.total) * 100) : null
  const [_hover, setHover] = useState(false)
  // Same red accent as the grid card — see ProjectCard for why it keys off the
  // lock stage rather than the date.
  const tone = lockTone(p.lock?.stage)
  // Locked projects are inert for non-admins — no navigation, no hover affordance.
  const open = canOpenProject(p.lock, isAdmin) ? onOpen : undefined

  return (
    <Card
      withBorder
      padding="sm"
      radius="md"
      className={tone.attr ? classes.accent : undefined}
      pos="relative"
      data-lock-tone={tone.attr ?? undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ cursor: open ? 'pointer' : 'default', transition: 'box-shadow 120ms ease' }}
      onClick={open}
    >
      {p.lock?.locked && <OverdueStamp size="row" />}
      <Group gap="sm" wrap="nowrap" justify="space-between">
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
          <Text fw={600} size="sm" truncate style={{ minWidth: 0, flex: '0 1 auto', maxWidth: 260 }}>
            {p.name}
          </Text>
          <Group gap={4} wrap="nowrap" visibleFrom="sm">
            <Badge color={STATUS_COLOR[p.status]} variant="light" size="xs">
              {p.status.replace('_', ' ')}
            </Badge>
            <Badge color={PRIORITY_COLOR[p.priority]} variant="dot" size="xs">
              {p.priority}
            </Badge>
            {p.lock?.locked && (
              <Tooltip label="Terkunci karena deadline lewat tanpa keputusan — hanya admin yang bisa membukanya">
                <Badge color="red" variant="filled" size="xs" leftSection={<TbLock size={10} />}>
                  TERKUNCI
                </Badge>
              </Tooltip>
            )}
            {overdue && (
              <Badge color="red" variant="filled" size="xs">
                Overdue {daysOver}d
              </Badge>
            )}
          </Group>
        </Group>

        <Group gap="lg" wrap="nowrap" visibleFrom="md" style={{ flexShrink: 0 }}>
          {taskDone !== null && (
            <Group gap={6} wrap="nowrap">
              <Box style={{ width: 80 }}>
                <Progress value={taskDone} size="xs" color={taskDone === 100 ? 'green' : 'blue'} />
              </Box>
              <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                {taskDone}%
              </Text>
            </Group>
          )}
          {(p.startsAt || p.endsAt) && (
            <Group gap={4} wrap="nowrap">
              <TbCalendarEvent size={12} color="var(--mantine-color-dimmed)" />
              <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                {formatDate(p.endsAt) ?? '—'}
              </Text>
            </Group>
          )}
          <Group gap={4} wrap="nowrap">
            <TbUsers size={12} color="var(--mantine-color-dimmed)" />
            <Text size="xs" c="dimmed">
              {p._count.members}
            </Text>
          </Group>
          <Text size="xs" c="dimmed" truncate style={{ maxWidth: 120 }}>
            {p.owner.name}
          </Text>
        </Group>

        {canEdit && (
          <Tooltip label="Edit project">
            <ActionIcon
              variant="subtle"
              size="sm"
              style={{ flexShrink: 0 }}
              onClick={(e) => {
                e.stopPropagation()
                onEdit()
              }}
            >
              <TbPencil size={14} />
            </ActionIcon>
          </Tooltip>
        )}
      </Group>
    </Card>
  )
}
