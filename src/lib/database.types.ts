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
      app_settings: {
        Row: {
          company_name: string
          created_at: string
          logo_path: string | null
          owner_id: string
          phone: string
          starter_data_created_at: string | null
          updated_at: string
        }
        Insert: {
          company_name?: string
          created_at?: string
          logo_path?: string | null
          owner_id?: string
          phone?: string
          starter_data_created_at?: string | null
          updated_at?: string
        }
        Update: {
          company_name?: string
          created_at?: string
          logo_path?: string | null
          owner_id?: string
          phone?: string
          starter_data_created_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      client_payments: {
        Row: {
          amount: number
          cancel_reason: string
          cancelled_at: string | null
          comment: string
          created_at: string
          date: string
          id: string
          object_id: string
          owner_id: string
          updated_at: string
        }
        Insert: {
          amount: number
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date: string
          id?: string
          object_id: string
          owner_id?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          cancel_reason?: string
          cancelled_at?: string | null
          comment?: string
          created_at?: string
          date?: string
          id?: string
          object_id?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_payments_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_payments_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          address: string
          archived_at: string | null
          created_at: string
          id: string
          name: string
          notes: string
          owner_id: string
          phone: string
          phone_extra: string
          updated_at: string
        }
        Insert: {
          address?: string
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          notes?: string
          owner_id?: string
          phone?: string
          phone_extra?: string
          updated_at?: string
        }
        Update: {
          address?: string
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          notes?: string
          owner_id?: string
          phone?: string
          phone_extra?: string
          updated_at?: string
        }
        Relationships: []
      }
      expense_categories: {
        Row: {
          created_at: string
          id: string
          is_hidden: boolean
          name: string
          owner_id: string
          requires_title: boolean
          sort: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name: string
          owner_id?: string
          requires_title?: boolean
          sort?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name?: string
          owner_id?: string
          requires_title?: boolean
          sort?: number
          updated_at?: string
        }
        Relationships: []
      }
      expenses: {
        Row: {
          amount: number
          cancel_reason: string
          cancelled_at: string | null
          category_id: string
          comment: string
          created_at: string
          date: string
          id: string
          object_id: string | null
          owner_id: string
          title: string
          updated_at: string
        }
        Insert: {
          amount: number
          cancel_reason?: string
          cancelled_at?: string | null
          category_id: string
          comment?: string
          created_at?: string
          date: string
          id?: string
          object_id?: string | null
          owner_id?: string
          title?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          cancel_reason?: string
          cancelled_at?: string | null
          category_id?: string
          comment?: string
          created_at?: string
          date?: string
          id?: string
          object_id?: string | null
          owner_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      object_photos: {
        Row: {
          caption: string
          created_at: string
          id: string
          object_id: string
          owner_id: string
          stage: string
          storage_path: string
          updated_at: string
        }
        Insert: {
          caption?: string
          created_at?: string
          id?: string
          object_id: string
          owner_id?: string
          stage: string
          storage_path: string
          updated_at?: string
        }
        Update: {
          caption?: string
          created_at?: string
          id?: string
          object_id?: string
          owner_id?: string
          stage?: string
          storage_path?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "object_photos_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "object_photos_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "v_object_summary"
            referencedColumns: ["id"]
          },
        ]
      }
      object_statuses: {
        Row: {
          created_at: string
          id: string
          is_completed: boolean
          is_hidden: boolean
          name: string
          owner_id: string
          sort: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_completed?: boolean
          is_hidden?: boolean
          name: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_completed?: boolean
          is_hidden?: boolean
          name?: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Relationships: []
      }
      objects: {
        Row: {
          address: string
          archived_at: string | null
          client_id: string
          completed_at: string | null
          created_at: string
          estimate_agreed_at: string | null
          facade_area_m2: number | null
          final_expenses_cost: number | null
          final_materials_cost: number | null
          final_price: number | null
          final_profit: number | null
          id: string
          name: string
          owner_id: string
          price: number | null
          start_date: string | null
          status_id: string | null
          updated_at: string
          work_notes: string
        }
        Insert: {
          address: string
          archived_at?: string | null
          client_id: string
          completed_at?: string | null
          created_at?: string
          estimate_agreed_at?: string | null
          facade_area_m2?: number | null
          final_expenses_cost?: number | null
          final_materials_cost?: number | null
          final_price?: number | null
          final_profit?: number | null
          id?: string
          name: string
          owner_id?: string
          price?: number | null
          start_date?: string | null
          status_id?: string | null
          updated_at?: string
          work_notes?: string
        }
        Update: {
          address?: string
          archived_at?: string | null
          client_id?: string
          completed_at?: string | null
          created_at?: string
          estimate_agreed_at?: string | null
          facade_area_m2?: number | null
          final_expenses_cost?: number | null
          final_materials_cost?: number | null
          final_price?: number | null
          final_profit?: number | null
          id?: string
          name?: string
          owner_id?: string
          price?: number | null
          start_date?: string | null
          status_id?: string | null
          updated_at?: string
          work_notes?: string
        }
        Relationships: [
          {
            foreignKeyName: "objects_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "object_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      operation_history: {
        Row: {
          action: string
          changed_at: string
          id: string
          new_values: Json
          old_values: Json
          owner_id: string
          record_id: string
          source: string
          table_name: string
        }
        Insert: {
          action: string
          changed_at?: string
          id?: string
          new_values: Json
          old_values: Json
          owner_id: string
          record_id: string
          source?: string
          table_name: string
        }
        Update: {
          action?: string
          changed_at?: string
          id?: string
          new_values?: Json
          old_values?: Json
          owner_id?: string
          record_id?: string
          source?: string
          table_name?: string
        }
        Relationships: []
      }
      units: {
        Row: {
          created_at: string
          id: string
          is_hidden: boolean
          name: string
          owner_id: string
          sort: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_hidden?: boolean
          name?: string
          owner_id?: string
          sort?: number
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      v_object_summary: {
        Row: {
          address: string | null
          archived_at: string | null
          client_id: string | null
          client_name: string | null
          client_phone: string | null
          completed_at: string | null
          cost_total: number | null
          created_at: string | null
          expected_profit: number | null
          expenses_total: number | null
          id: string | null
          left_to_pay: number | null
          name: string | null
          owner_id: string | null
          paid: number | null
          payments_count: number | null
          price: number | null
          start_date: string | null
          status_id: string | null
          status_is_completed: boolean | null
          status_name: string | null
        }
        Relationships: [
          {
            foreignKeyName: "objects_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "object_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      check_business_date: { Args: { d: string }; Returns: undefined }
      ensure_starter_data: { Args: never; Returns: boolean }
      kyiv_today: { Args: never; Returns: string }
      list_orphan_photo_files: { Args: never; Returns: string[] }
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
