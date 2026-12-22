export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      announcements: {
        Row: {
          content: string
          created_at: string
          created_by: number
          ends_at: string
          id: number
          sort_order: number
          starts_at: string
          title: string
          updated_at: string
        }
        Insert: {
          content: string
          created_at?: string
          created_by: number
          ends_at: string
          id?: never
          sort_order?: number
          starts_at: string
          title: string
          updated_at?: string
        }
        Update: {
          content?: string
          created_at?: string
          created_by?: number
          ends_at?: string
          id?: never
          sort_order?: number
          starts_at?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          admin_id: number
          after: Json | null
          before: Json | null
          created_at: string
          id: number
          target_id: number | null
          target_type: string
        }
        Insert: {
          action: string
          admin_id: number
          after?: Json | null
          before?: Json | null
          created_at?: string
          id?: never
          target_id?: number | null
          target_type: string
        }
        Update: {
          action?: string
          admin_id?: number
          after?: Json | null
          before?: Json | null
          created_at?: string
          id?: never
          target_id?: number | null
          target_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_admin_id_fkey"
            columns: ["admin_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      banks: {
        Row: {
          account_lengths: number[]
          code: string
          created_at: string
          is_active: boolean
          length_source: string | null
          name: string
          updated_at: string
        }
        Insert: {
          account_lengths?: number[]
          code: string
          created_at?: string
          is_active?: boolean
          length_source?: string | null
          name: string
          updated_at?: string
        }
        Update: {
          account_lengths?: number[]
          code?: string
          created_at?: string
          is_active?: boolean
          length_source?: string | null
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      booking_slots: {
        Row: {
          booking_id: number | null
          closure_id: number | null
          created_at: string
          date: string
          hour: number
          venue_id: number
        }
        Insert: {
          booking_id?: number | null
          closure_id?: number | null
          created_at?: string
          date: string
          hour: number
          venue_id: number
        }
        Update: {
          booking_id?: number | null
          closure_id?: number | null
          created_at?: string
          date?: string
          hour?: number
          venue_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "booking_slots_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_slots_closure_id_fkey"
            columns: ["closure_id"]
            isOneToOne: false
            referencedRelation: "venue_closures"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_slots_venue_id_fkey"
            columns: ["venue_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          amount: number
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          date: string
          expires_at: string
          hours: number
          id: number
          paid_at: string | null
          price_per_hour: number
          start_hour: number
          status: string
          triggered_ban: boolean
          unpaid_counted: boolean
          updated_at: string
          user_id: number
          venue_id: number
          confirmed_at: string | null
        }
        Insert: {
          amount: number
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          date: string
          expires_at: string
          hours: number
          id?: never
          paid_at?: string | null
          price_per_hour: number
          start_hour: number
          status?: string
          triggered_ban?: boolean
          unpaid_counted?: boolean
          updated_at?: string
          user_id: number
          venue_id: number
          confirmed_at?: string | null
        }
        Update: {
          amount?: number
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          date?: string
          expires_at?: string
          hours?: number
          id?: never
          paid_at?: string | null
          price_per_hour?: number
          start_hour?: number
          status?: string
          triggered_ban?: boolean
          unpaid_counted?: boolean
          updated_at?: string
          user_id?: number
          venue_id?: number
          confirmed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bookings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_venue_id_fkey"
            columns: ["venue_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id"]
          },
        ]
      }
      drive_exports: {
        Row: {
          created_at: string
          drive_file_id: string | null
          error: string | null
          file_name: string | null
          id: number
          is_test: boolean
          period: string
          period_type: string
          row_count: number | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          drive_file_id?: string | null
          error?: string | null
          file_name?: string | null
          id?: never
          is_test?: boolean
          period: string
          period_type: string
          row_count?: number | null
          status: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          drive_file_id?: string | null
          error?: string | null
          file_name?: string | null
          id?: never
          is_test?: boolean
          period?: string
          period_type?: string
          row_count?: number | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      line_reminders: {
        Row: {
          attempts: number
          booking_id: number
          created_at: string
          error: string | null
          id: number
          kind: string
          message_id: string
          sent_at: string | null
          status: string
          updated_at: string
          user_id: number
        }
        Insert: {
          attempts?: number
          booking_id: number
          created_at?: string
          error?: string | null
          id?: never
          kind: string
          message_id: string
          sent_at?: string | null
          status?: string
          updated_at?: string
          user_id: number
        }
        Update: {
          attempts?: number
          booking_id?: number
          created_at?: string
          error?: string | null
          id?: never
          kind?: string
          message_id?: string
          sent_at?: string | null
          status?: string
          updated_at?: string
          user_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "line_reminders_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "line_reminders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      mock_bank_transfers: {
        Row: {
          account_hash: string | null
          account_tail: string | null
          amount: number | null
          created_at: string
          ref: string
          transferred: boolean
          status: string
        }
        Insert: {
          account_hash?: string | null
          account_tail?: string | null
          amount?: number | null
          created_at?: string
          ref: string
          transferred: boolean
          status: string
        }
        Update: {
          account_hash?: string | null
          account_tail?: string | null
          amount?: number | null
          created_at?: string
          ref?: string
          transferred?: boolean
          status?: string
        }
        Relationships: []
      }
      payment_notifications: {
        Row: {
          created_at: string
          id: number
          invalid_reason: string | null
          is_valid: boolean
          merchant_trade_no: string
          payload: Json
          received_at: string
          processed_at: string | null
          result: string | null
        }
        Insert: {
          created_at?: string
          id?: never
          invalid_reason?: string | null
          is_valid: boolean
          merchant_trade_no: string
          payload: Json
          received_at?: string
          processed_at?: string | null
          result?: string | null
        }
        Update: {
          created_at?: string
          id?: never
          invalid_reason?: string | null
          is_valid?: boolean
          merchant_trade_no?: string
          payload?: Json
          received_at?: string
          processed_at?: string | null
          result?: string | null
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount: number
          booking_id: number
          created_at: string
          ecpay_trade_no: string | null
          id: number
          merchant_trade_no: string
          paid_at: string | null
          payment_type: string | null
          query_count: number
          receipt_customer_name: string | null
          receipt_no: string | null
          returned_at: string | null
          status: string
          updated_at: string
          extra_reason: string | null
          received_amount: number | null
          anomaly: string | null
          anomaly_at: string | null
          ecpay_paid_at: string | null
          unknown_count: number
          reconcile_count: number
          last_queried_at: string | null
          lease_until: string | null
          lease_token: string | null
        }
        Insert: {
          amount: number
          booking_id: number
          created_at?: string
          ecpay_trade_no?: string | null
          id?: never
          merchant_trade_no: string
          paid_at?: string | null
          payment_type?: string | null
          query_count?: number
          receipt_customer_name?: string | null
          receipt_no?: string | null
          returned_at?: string | null
          status?: string
          updated_at?: string
          extra_reason?: string | null
          received_amount?: number | null
          anomaly?: string | null
          anomaly_at?: string | null
          ecpay_paid_at?: string | null
          unknown_count?: number
          reconcile_count?: number
          last_queried_at?: string | null
          lease_until?: string | null
          lease_token?: string | null
        }
        Update: {
          amount?: number
          booking_id?: number
          created_at?: string
          ecpay_trade_no?: string | null
          id?: never
          merchant_trade_no?: string
          paid_at?: string | null
          payment_type?: string | null
          query_count?: number
          receipt_customer_name?: string | null
          receipt_no?: string | null
          returned_at?: string | null
          status?: string
          updated_at?: string
          extra_reason?: string | null
          received_amount?: number | null
          anomaly?: string | null
          anomaly_at?: string | null
          ecpay_paid_at?: string | null
          unknown_count?: number
          reconcile_count?: number
          last_queried_at?: string | null
          lease_until?: string | null
          lease_token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      refunds: {
        Row: {
          account_masked: string
          account_no: string | null
          amount: number
          bank_code: string
          booking_id: number
          confirming_since: string | null
          created_at: string
          failure_reason: string | null
          id: number
          payment_id: number
          reason: string
          receipt_customer_name: string | null
          refund_receipt_no: string | null
          status: string
          succeeded_at: string | null
          transfer_ref: string | null
          updated_at: string
          last_checked_at: string | null
        }
        Insert: {
          account_masked: string
          account_no?: string | null
          amount: number
          bank_code: string
          booking_id: number
          confirming_since?: string | null
          created_at?: string
          failure_reason?: string | null
          id?: never
          payment_id: number
          reason: string
          receipt_customer_name?: string | null
          refund_receipt_no?: string | null
          status?: string
          succeeded_at?: string | null
          transfer_ref?: string | null
          updated_at?: string
          last_checked_at?: string | null
        }
        Update: {
          account_masked?: string
          account_no?: string | null
          amount?: number
          bank_code?: string
          booking_id?: number
          confirming_since?: string | null
          created_at?: string
          failure_reason?: string | null
          id?: never
          payment_id?: number
          reason?: string
          receipt_customer_name?: string | null
          refund_receipt_no?: string | null
          status?: string
          succeeded_at?: string | null
          transfer_ref?: string | null
          updated_at?: string
          last_checked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "refunds_bank_code_fkey"
            columns: ["bank_code"]
            isOneToOne: false
            referencedRelation: "banks"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "refunds_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          ban_reason: string | null
          banned_until: string | null
          created_at: string
          deleted_at: string | null
          deletion_requested_at: string | null
          id: number
          is_line_friend: boolean
          line_display_name: string | null
          line_id_hash: string | null
          line_user_id: string | null
          /** 當過測試帳號（line_user_id 是 test- 開頭）就一直是 true，刪除帳號清空 LINE 編號後也是（024 改成觸發器設定） */
          is_test: boolean
          /** 024：提前解除禁約的時間，「今天取消幾筆待付款」從這之後算 */
          cancels_reset_at: string | null
          name: string | null
          phone: string | null
          privacy_agreed_at: string | null
          role: string
          suspend_reason: string | null
          suspended_at: string | null
          token_version: number
          unpaid_count: number
          unpaid_month: string | null
          updated_at: string
          unpaid_ban_month: string | null
          replaced_ban_until: string | null
          replaced_ban_reason: string | null
        }
        Insert: {
          ban_reason?: string | null
          banned_until?: string | null
          created_at?: string
          deleted_at?: string | null
          deletion_requested_at?: string | null
          id?: never
          is_line_friend?: boolean
          line_display_name?: string | null
          line_id_hash?: string | null
          line_user_id?: string | null
          name?: string | null
          phone?: string | null
          privacy_agreed_at?: string | null
          role?: string
          suspend_reason?: string | null
          suspended_at?: string | null
          token_version?: number
          unpaid_count?: number
          unpaid_month?: string | null
          updated_at?: string
          unpaid_ban_month?: string | null
          replaced_ban_until?: string | null
          replaced_ban_reason?: string | null
          cancels_reset_at?: string | null
        }
        Update: {
          ban_reason?: string | null
          banned_until?: string | null
          created_at?: string
          deleted_at?: string | null
          deletion_requested_at?: string | null
          id?: never
          is_line_friend?: boolean
          line_display_name?: string | null
          line_id_hash?: string | null
          line_user_id?: string | null
          name?: string | null
          phone?: string | null
          privacy_agreed_at?: string | null
          role?: string
          suspend_reason?: string | null
          suspended_at?: string | null
          token_version?: number
          unpaid_count?: number
          unpaid_month?: string | null
          updated_at?: string
          unpaid_ban_month?: string | null
          replaced_ban_until?: string | null
          replaced_ban_reason?: string | null
          cancels_reset_at?: string | null
        }
        Relationships: []
      }
      venue_closures: {
        Row: {
          created_at: string
          created_by: number
          date: string
          end_hour: number
          id: number
          reason: string
          start_hour: number
          venue_id: number
        }
        Insert: {
          created_at?: string
          created_by: number
          date: string
          end_hour: number
          id?: never
          reason: string
          start_hour: number
          venue_id: number
        }
        Update: {
          created_at?: string
          created_by?: number
          date?: string
          end_hour?: number
          id?: never
          reason?: string
          start_hour?: number
          venue_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "venue_closures_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "venue_closures_venue_id_fkey"
            columns: ["venue_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id"]
          },
        ]
      }
      venues: {
        Row: {
          capacity: number
          close_hour: number
          created_at: string
          equipment: string
          id: number
          is_active: boolean
          name: string
          notes: string
          open_hour: number
          photo_urls: string[]
          price_per_hour: number
          sort_order: number
          type: string
          updated_at: string
        }
        Insert: {
          capacity: number
          close_hour?: number
          created_at?: string
          equipment?: string
          id?: never
          is_active?: boolean
          name: string
          notes?: string
          open_hour?: number
          photo_urls?: string[]
          price_per_hour?: number
          sort_order?: number
          type: string
          updated_at?: string
        }
        Update: {
          capacity?: number
          close_hour?: number
          created_at?: string
          equipment?: string
          id?: never
          is_active?: boolean
          name?: string
          notes?: string
          open_hour?: number
          photo_urls?: string[]
          price_per_hour?: number
          sort_order?: number
          type?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      booking_starts_at: { Args: { p_date: string; p_start_hour: number }; Returns: string }
      pending_cancels_today: { Args: { p_user_id: number }; Returns: number }
      cancel_booking: {
        Args: {
          p_account_no: string | null
          p_account_masked: string | null
          p_bank_code: string | null
          p_booking_id: number
          p_user_id: number
        }
        Returns: Json
      }
      complete_refund: { Args: { p_refund_id: number; p_transfer_ref: string; p_admin_id?: number }; Returns: Json }
      create_refund: {
        Args: {
          p_account_no: string
          p_account_masked: string
          p_bank_code: string
          p_booking_id: number
          p_user_id: number
        }
        Returns: Json
      }
      fail_refund: { Args: { p_reason: string; p_refund_id: number; p_admin_id?: number }; Returns: boolean }
      mark_refund_confirming: { Args: { p_refund_id: number }; Returns: boolean }
      retry_refund: { Args: { p_refund_id: number; p_admin_id?: number }; Returns: number | null }
      // 021（12/07）付款、退款、綠界的一致性（ACID 檢查）
      count_payment_query: { Args: { p_payment_id: number; p_query_count: number; p_lease_token?: string }; Returns: boolean }
      note_unknown_query: { Args: { p_payment_id: number; p_lease_token?: string }; Returns: boolean }
      finish_reconcile: { Args: { p_payment_id: number; p_reconcile_count: number; p_unresolved: boolean; p_lease_token?: string }; Returns: boolean }
      touch_refund_check: { Args: { p_refund_id: number }; Returns: undefined }
      admin_accept_mismatch: { Args: { p_admin_id: number; p_payment_id: number; p_received_amount: number; p_ecpay_trade_no: string }; Returns: undefined }
      create_extra_refund: {
        Args: {
          p_account_no: string
          p_account_masked: string
          p_bank_code: string
          p_payment_id: number
          p_user_id: number
        }
        Returns: Json
      }
      has_waiting_payment: { Args: { p_booking_id: number; p_except_payment_id: number; p_expires_at: string }; Returns: boolean }
      settle_confirming_booking: { Args: { p_booking_id: number; p_payment_id: number }; Returns: undefined }
      create_booking: {
        Args: {
          p_date: string
          p_hours: number
          p_start_hour: number
          p_user_id: number
          p_venue_id: number
        }
        Returns: Json
      }
      expire_booking: { Args: { p_booking_id: number }; Returns: undefined }
      expire_bookings: { Args: never; Returns: number }
      expire_confirming_booking: { Args: { p_booking_id: number }; Returns: boolean }
      expire_user_bookings: { Args: { p_user_id: number }; Returns: number }
      finish_confirming_query: {
        Args: { p_payment_id: number; p_query_count: number; p_lease_token?: string }
        Returns: Json
      }
      // 017（11/30）後台：場地設定、暫停開放、操作紀錄（回傳 { ok, ... }，見 migration 註解）
      admin_create_venue: {
        Args: { p_admin_id: number; p_name: string; p_type: string; p_capacity: number; p_price_per_hour?: number; p_open_hour?: number; p_close_hour?: number; p_equipment?: string; p_notes?: string }
        Returns: Json
      }
      admin_update_venue: { Args: { p_admin_id: number; p_venue_id: number; p_changes: Json }; Returns: Json }
      admin_create_closure: {
        Args: { p_admin_id: number; p_venue_id: number; p_date: string; p_start_hour: number; p_end_hour: number; p_reason: string }
        Returns: Json
      }
      admin_cancel_closure: { Args: { p_admin_id: number; p_closure_id: number }; Returns: Json }
      // 024（12/21）會員管理（D4）、刪除帳號（A2）
      admin_suspend_user: { Args: { p_admin_id: number; p_user_id: number; p_reason: string }; Returns: Json }
      admin_unsuspend_user: { Args: { p_admin_id: number; p_user_id: number }; Returns: Json }
      admin_lift_ban: { Args: { p_admin_id: number; p_user_id: number }; Returns: Json }
      admin_create_announcement: {
        // 026 起後台用收時間的版本（p_starts_at、p_ends_at）；收日期的保留給舊程式
        Args:
          | { p_admin_id: number; p_title: string; p_note: string; p_starts_at: string; p_ends_at: string }
          | { p_admin_id: number; p_title: string; p_note: string; p_start_date: string; p_end_date: string }
        Returns: Json
      }
      admin_update_announcement: {
        Args:
          | { p_admin_id: number; p_id: number; p_title: string; p_note: string; p_starts_at: string; p_ends_at: string }
          | { p_admin_id: number; p_id: number; p_title: string; p_note: string; p_start_date: string; p_end_date: string }
        Returns: Json
      }
      admin_delete_announcement: { Args: { p_admin_id: number; p_id: number }; Returns: Json }
      admin_move_announcement: { Args: { p_admin_id: number; p_id: number; p_offset: number }; Returns: Json }
      account_open_items: { Args: { p_user_id: number }; Returns: Json }
      request_account_deletion: { Args: { p_user_id: number; p_line_id_hash: string }; Returns: Json }
      purge_deleted_accounts: { Args: { p_user_id?: number }; Returns: number }
      mark_paid: {
        Args: {
          p_amount: number
          p_ecpay_trade_no: string
          p_paid_at?: string
          p_payment_type: string
          p_trade_no: string
        }
        Returns: Json
      }
      mark_payment_failed: {
        Args: { p_ecpay_trade_no: string; p_trade_no: string }
        Returns: undefined
      }
      mark_payment_returned: { Args: { p_trade_no: string }; Returns: number }
      next_receipt_no: { Args: { p_prefix: string }; Returns: string }
      reset_unpaid_counts: { Args: never; Returns: number }
      taipei_month: { Args: { p_at: string }; Returns: string }
      undo_unpaid_count: { Args: { p_booking_id: number }; Returns: undefined }
      start_payment: {
        Args: { p_booking_id: number; p_trade_no: string; p_user_id: number }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
