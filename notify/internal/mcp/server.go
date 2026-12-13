package mcp

import (
	"encoding/json"
	"net/http"
)

type RPCRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      any             `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type RPCResponse struct {
	JSONRPC string    `json:"jsonrpc"`
	ID      any       `json:"id"`
	Result  any       `json:"result,omitempty"`
	Error   *RPCError `json:"error,omitempty"`
}

type RPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// Handler serves MCP JSON-RPC 2.0 requests (initialize, tools/list, tools/call).
func Handler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var req RPCRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.JSONRPC != "2.0" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(RPCResponse{
			JSONRPC: "2.0",
			Error:   &RPCError{Code: -32600, Message: "invalid JSON-RPC 2.0 payload"},
		})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	switch req.Method {
	case "initialize":
		_ = json.NewEncoder(w).Encode(RPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": "2025-03-26",
				"serverInfo":      map[string]string{"name": "notify-mcp", "version": "1.0.0"},
				"capabilities":    map[string]any{"tools": map[string]any{}},
			},
		})
	case "tools/list":
		_ = json.NewEncoder(w).Encode(RPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"tools": []map[string]any{
					{"name": "send_notification", "description": "Dispatch notification via customer preferred channels"},
					{"name": "get_smtp_pool_status", "description": "Inspect SMTP relay failover & quota pool"},
					{"name": "check_group_quota", "description": "Check remaining daily/monthly group notification quotas"},
				},
			},
		})
	default:
		_ = json.NewEncoder(w).Encode(RPCResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &RPCError{Code: -32601, Message: "method not found"},
		})
	}
}
