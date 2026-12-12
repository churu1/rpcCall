package grpc

import (
	"fmt"
	"strings"

	"github.com/jhump/protoreflect/desc"
	"google.golang.org/protobuf/types/descriptorpb"
)

type MethodSchema struct {
	Input    string                   `json:"input"`
	Output   string                   `json:"output"`
	Comment  string                   `json:"comment"`
	Messages map[string][]SchemaField `json:"messages"`
}

type SchemaField struct {
	Number   int32    `json:"number"`
	Name     string   `json:"name"`
	JSONName string   `json:"jsonName"`
	Type     string   `json:"type"`
	Rule     string   `json:"rule"`
	Oneof    string   `json:"oneof"`
	Comment  string   `json:"comment"`
	Message  string   `json:"message"`
	Values   []string `json:"values,omitempty"`
}

func schemaComment(loc *descriptorpb.SourceCodeInfo_Location) string {
	return strings.TrimSpace(loc.GetLeadingComments() + "\n" + loc.GetTrailingComments())
}

// MethodSchema only walks descriptors already loaded for this project.
// Each message is emitted once, even for recursive or shared types.
func (c *Caller) MethodSchema(projectID, serviceName, methodName string) (*MethodSchema, error) {
	md, err := c.findMethodDescriptor(projectID, serviceName, methodName)
	if err != nil {
		return nil, err
	}
	schema := &MethodSchema{
		Input: md.GetInputType().GetFullyQualifiedName(), Output: md.GetOutputType().GetFullyQualifiedName(),
		Comment: schemaComment(md.GetSourceInfo()), Messages: make(map[string][]SchemaField),
	}
	var queue []*desc.MessageDescriptor
	enqueue := func(m *desc.MessageDescriptor) string {
		name := m.GetFullyQualifiedName()
		if _, seen := schema.Messages[name]; !seen {
			schema.Messages[name] = []SchemaField{}
			queue = append(queue, m)
		}
		return name
	}
	enqueue(md.GetInputType())
	enqueue(md.GetOutputType())
	for len(queue) > 0 {
		msg := queue[0]
		queue = queue[1:]
		name := msg.GetFullyQualifiedName()
		for _, field := range msg.GetFields() {
			f := SchemaField{Number: field.GetNumber(), Name: field.GetName(), JSONName: field.GetJSONName(), Comment: schemaComment(field.GetSourceInfo())}
			value := field
			switch {
			case field.IsMap():
				value = field.GetMapValueType()
			case field.IsRepeated():
				f.Rule = "repeated"
			case field.IsRequired():
				f.Rule = "required"
			case field.IsProto3Optional():
				f.Rule = "optional"
			case field.GetOneOf() != nil:
				f.Oneof = field.GetOneOf().GetName()
			case !field.GetFile().IsProto3():
				f.Rule = "optional"
			}
			switch {
			case value.GetMessageType() != nil:
				f.Message = enqueue(value.GetMessageType())
				f.Type = f.Message
			case value.GetEnumType() != nil:
				enum := value.GetEnumType()
				f.Type = enum.GetFullyQualifiedName()
				for _, v := range enum.GetValues() {
					f.Values = append(f.Values, fmt.Sprintf("%s = %d", v.GetName(), v.GetNumber()))
				}
			default:
				f.Type = value.UnwrapField().Kind().String()
			}
			if field.IsMap() {
				f.Type = fmt.Sprintf("map<%s, %s>", field.GetMapKeyType().UnwrapField().Kind(), f.Type)
			}
			schema.Messages[name] = append(schema.Messages[name], f)
		}
	}
	return schema, nil
}
