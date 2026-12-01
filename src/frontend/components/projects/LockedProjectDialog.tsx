import { Alert, Button, Group, Modal, Stack, Text, ThemeIcon } from '@mantine/core'
import { useEffect } from 'react'
import { TbAlertTriangle, TbBell, TbCircleCheck } from 'react-icons/tb'
import { describeOverdue } from '../../../lib/project-lock-tone'
import { useRequestDecision } from '../ProjectDetailView/useRequestDecision'
import { formatDate } from './helpers'
import type { ProjectListItem } from './types'

// One instance for the whole list: non-admins land here instead of on a project
// they cannot read. The only thing they can do is nudge the admins who decide.
export function LockedProjectDialog({ project, onClose }: { project: ProjectListItem | null; onClose: () => void }) {
  const request = useRequestDecision(project?.id ?? '')
  // The mutation state is shared across projects; clear it when another one opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset must only fire when the project id changes
  useEffect(() => request.reset(), [project?.id])

  return (
    <Modal
      opened={!!project}
      onClose={onClose}
      centered
      title={
        <Group gap="xs" wrap="nowrap">
          <ThemeIcon color="red" variant="light" radius="md">
            <TbAlertTriangle size={18} />
          </ThemeIcon>
          <Text fw={700}>Proyek terkunci karena melewati deadline</Text>
        </Group>
      }
    >
      {project && (
        <Stack gap="md">
          <Stack gap={2}>
            <Text fw={600}>{project.name}</Text>
            {project.lock && <Text size="sm">{describeOverdue(project.lock, formatDate(project.endsAt))}</Text>}
          </Stack>
          <Text size="sm">
            Semua perubahan dibekukan dan isi proyek tidak bisa dibuka sampai ada keputusan. Hanya admin sistem (ADMIN
            atau SUPER_ADMIN) yang bisa membuka kunci ini: memperpanjang deadline, atau menandainya Selesai atau
            Dibatalkan.
          </Text>
          <Text size="sm">Kirim permintaan supaya admin segera memutuskan.</Text>
          {request.isSuccess && (
            <Alert color="teal" variant="light" icon={<TbCircleCheck size={16} />} radius="md">
              {request.data.deduped
                ? 'Permintaan kamu sebelumnya masih berlaku — admin sudah diberi tahu.'
                : 'Permintaan terkirim ke pemilik proyek, PM, dan admin. Tunggu keputusan admin.'}
            </Alert>
          )}
          {request.isError && (
            <Alert color="red" variant="light" icon={<TbAlertTriangle size={16} />} radius="md">
              Permintaan gagal dikirim: {request.error.message}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Tutup
            </Button>
            <Button
              leftSection={<TbBell size={16} />}
              loading={request.isPending}
              disabled={request.isSuccess}
              onClick={() => request.mutate()}
            >
              Minta keputusan ke admin
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  )
}
