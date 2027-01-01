import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { APP_VERSION } from '@/lib/appVersion'
import type { FeedbackKind, FeedbackStatus } from '@/lib/database.types'
import { isNativePlatform } from '@/lib/platform'
import { supabase } from '@/lib/supabase'
import { showToast } from '@/lib/toast'

export interface FeedbackItem {
  id: string
  createdAt: string
  kind: FeedbackKind
  message: string
  page: string | null
  appVersion: string | null
  platform: string | null
  status: FeedbackStatus
  note: string | null
  senderId: string
  senderName: string
}

export const feedbackKeys = {
  isAdmin: (userId: string) => ['feedback', 'is-admin', userId] as const,
  list: ['feedback', 'list'] as const,
  accessKey: ['feedback', 'access-key'] as const,
}

/** Only decides what to show. The database enforces who can read feedback. */
export function useIsAppAdmin(userId: string | undefined) {
  return useQuery({
    queryKey: feedbackKeys.isAdmin(userId ?? ''),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('is_app_admin')
      if (error) throw error
      return data
    },
    enabled: Boolean(userId),
    staleTime: Infinity,
  })
}

/** Errors are left to the form, which keeps the text so it can be sent again. */
export function useSubmitFeedback() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { kind: FeedbackKind; message: string; page: string }) => {
      const { error } = await supabase.rpc('submit_feedback', {
        p_kind: input.kind,
        p_message: input.message,
        p_page: input.page,
        p_app_version: APP_VERSION,
        p_platform: isNativePlatform() ? 'app' : 'web',
      })
      if (error) throw error
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feedbackKeys.list }),
  })
}

export function useFeedbackList(enabled: boolean) {
  return useQuery({
    queryKey: feedbackKeys.list,
    queryFn: async (): Promise<FeedbackItem[]> => {
      const { data, error } = await supabase
        .from('feedback')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500)
      if (error) throw error
      const senderIds = [...new Set(data.map((row) => row.user_id))]
      const { data: profiles, error: profilesError } = await supabase
        .from('profiles')
        .select('id, display_name')
        .in('id', senderIds)
      if (profilesError) throw profilesError
      const names = new Map(profiles.map((p) => [p.id, p.display_name]))
      return data.map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        kind: row.kind,
        message: row.message,
        page: row.page,
        appVersion: row.app_version,
        platform: row.platform,
        status: row.status,
        note: row.note,
        senderId: row.user_id,
        senderName: names.get(row.user_id) ?? 'Unknown',
      }))
    },
    enabled,
  })
}

export function useTriageFeedback() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: FeedbackStatus }) => {
      const { error } = await supabase.rpc('triage_feedback', { p_id: id, p_status: status })
      if (error) throw error
    },
    onError: () => showToast("Couldn't save that change. Try again."),
    onSettled: () => queryClient.invalidateQueries({ queryKey: feedbackKeys.list }),
  })
}

/** When the access key was made and last used, or null if there isn't one. Never the key itself. */
export function useFeedbackKeyInfo(enabled: boolean) {
  return useQuery({
    queryKey: feedbackKeys.accessKey,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('feedback_key_info')
      if (error) throw error
      return data[0] ?? null
    },
    enabled,
  })
}

/** Resolves to the new key, which can't be fetched again afterwards. Replaces any existing one. */
export function useCreateFeedbackKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('create_feedback_key')
      if (error) throw error
      return data
    },
    onError: () => showToast("Couldn't create a key. Try again."),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feedbackKeys.accessKey }),
  })
}

export function useRevokeFeedbackKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('revoke_feedback_key')
      if (error) throw error
    },
    onError: () => showToast("Couldn't remove the key. Try again."),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feedbackKeys.accessKey }),
  })
}
